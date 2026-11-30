"""Local API exposing the SmartDJ library and its audio files to the frontend.

Run with::

    .venv/bin/python -m uvicorn api.main:app --reload --port 8000
"""

from __future__ import annotations

import os
import re
import sqlite3
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from api import auth, mixing, setup
from api.artwork import extract_artwork
from api.library import (
    DB_PATH,
    connect,
    fetch_audio_path,
    fetch_internal_id,
    fetch_playlists,
    fetch_track,
    fetch_track_ids_by_internal_ids,
    fetch_tracks,
    fetch_tracks_by_internal_ids,
    write_rating,
)

_ML_DIR = Path(__file__).resolve().parent.parent / "ml"
if str(_ML_DIR) not in sys.path:
    sys.path.insert(0, str(_ML_DIR))

from candidate_retriever import CandidateRetriver
from compatible_ranking import compatibility_ranking
from nearest_path import Nearest_Path

#: Local Vite always allowed. Extra demo hosts (e.g. Vercel) come from
#: ``CORS_ORIGINS`` in the environment — comma-separated full origins.
_LOCAL_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)


def _cors_origins() -> list[str]:
    extra = [
        origin.strip().rstrip("/")
        for origin in os.environ.get("CORS_ORIGINS", "").split(",")
        if origin.strip()
    ]
    # Preserve order, drop duplicates.
    return list(dict.fromkeys([*_LOCAL_ORIGINS, *extra]))


STREAM_CHUNK_BYTES = 256 * 1024

MEDIA_TYPES = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".flac": "audio/flac",
    ".wav": "audio/wav",
    ".aif": "audio/aiff",
    ".aiff": "audio/aiff",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
}

RANGE_PATTERN = re.compile(r"bytes=(\d*)-(\d*)")

app = FastAPI(title="SmartDJ Library API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Range", "Content-Type"],
    expose_headers=["Accept-Ranges", "Content-Range", "Content-Length"],
)

app.include_router(auth.router)
app.include_router(setup.router)
app.include_router(mixing.router)
mixing.apply_saved()

#: Route-level dependencies run before parameter dependencies, so an
#: unauthenticated request is rejected before the library database is opened.
SIGNED_IN = [Depends(auth.require_user)]

#: Parsing 3k rows is cheap but not free; reuse it until the library is re-ingested.
_catalog_cache: tuple[float, list[dict[str, Any]]] | None = None


def get_connection() -> Iterator[sqlite3.Connection]:
    """Per-request read-only connection; SQLite opens are cheap enough."""
    try:
        connection = connect(DB_PATH)
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    try:
        yield connection
    finally:
        connection.close()


@app.get("/api/health")
def health() -> dict[str, Any]:
    exists = DB_PATH.exists()
    return {
        "status": "ok" if exists else "missing-database",
        "database": str(DB_PATH),
        "database_exists": exists,
        "supabase_auth_configured": auth.SUPABASE_CONFIGURED,
    }


def _cached_catalog(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    global _catalog_cache

    mtime = DB_PATH.stat().st_mtime
    if _catalog_cache is not None and _catalog_cache[0] == mtime:
        return _catalog_cache[1]

    tracks = fetch_tracks(connection)
    _catalog_cache = (mtime, tracks)
    return tracks


@app.get("/api/tracks", dependencies=SIGNED_IN)
def list_tracks(
    min_duration: float = 0.0,
    connection: sqlite3.Connection = Depends(get_connection),
) -> list[dict[str, Any]]:
    """Full catalog without beatgrids, cached against the database mtime.

    ``min_duration`` (seconds) filters out sample-pack one-shots that Rekordbox
    indexed alongside real tracks; it defaults to 0 so nothing is hidden.
    """
    tracks = _cached_catalog(connection)
    if min_duration <= 0:
        return tracks
    return [
        track
        for track in tracks
        if (track["duration"] or 0.0) >= min_duration
    ]


@app.get("/api/tracks/{track_id}", dependencies=SIGNED_IN)
def get_track(
    track_id: int,
    connection: sqlite3.Connection = Depends(get_connection),
) -> dict[str, Any]:
    """One track including its tempo markers."""
    track = fetch_track(connection, track_id)
    if track is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {track_id}")
    return track


class RatingRequest(BaseModel):
    stars: int = Field(ge=0, le=5)


@app.post("/api/tracks/{track_id}/rating", dependencies=SIGNED_IN)
def set_track_rating(track_id: int, request: RatingRequest) -> dict[str, Any]:
    """Set a track's star rating (0 clears it)."""
    try:
        found = write_rating(DB_PATH, track_id, request.stars)
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    if not found:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {track_id}")
    return {"track_id": track_id, "stars": request.stars}


@app.get("/api/playlists", dependencies=SIGNED_IN)
def list_playlists(
    connection: sqlite3.Connection = Depends(get_connection),
) -> list[dict[str, Any]]:
    return fetch_playlists(connection)


def _require_mixable(track: dict[str, Any], role: str) -> None:
    title = track.get("title") or f"track {track.get('track_id')}"
    if not track.get("camelot_key") or not str(track["camelot_key"]).strip():
        raise HTTPException(
            status_code=400,
            detail=f"{role} '{title}' has no Camelot key",
        )
    if not track.get("bpm"):
        raise HTTPException(
            status_code=400,
            detail=f"{role} '{title}' has no BPM",
        )


@app.get("/api/compatible", dependencies=SIGNED_IN)
def compatible_tracks(
    track_id: int = Query(..., description="Rekordbox track_id to rank against"),
    connection: sqlite3.Connection = Depends(get_connection),
) -> dict[str, Any]:
    """Every key- and BPM-compatible track with a 0-1 compatibility score, best first."""
    seed = fetch_track(connection, track_id)
    if seed is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {track_id}")
    _require_mixable(seed, "Track")

    seed_pk = fetch_internal_id(connection, track_id)
    if seed_pk is None:
        raise HTTPException(status_code=404, detail="Track is missing from the library")

    ranked = compatibility_ranking(CandidateRetriver(str(DB_PATH)), seed_pk).rank()
    track_ids = fetch_track_ids_by_internal_ids(connection, [row["id"] for row in ranked])

    results = []
    for row in ranked:
        candidate_track_id = track_ids.get(row["id"])
        if candidate_track_id is None:
            continue
        entry = {key: value for key, value in row.items() if key != "id"}
        results.append({"track_id": candidate_track_id, **entry})
    return {"track_id": track_id, "results": results}


@app.get("/api/mix-path", dependencies=SIGNED_IN)
def mix_path(
    start_id: int = Query(..., description="Rekordbox track_id of the opener"),
    goal_id: int = Query(..., description="Rekordbox track_id of the closer"),
    max_hops: int = Query(10, ge=1, le=15),
    genres: list[str] = Query(
        default=[],
        description="Macro genres intermediate tracks must belong to (repeatable)",
    ),
    connection: sqlite3.Connection = Depends(get_connection),
) -> dict[str, Any]:
    """Shortest mixable route between two library tracks (Dijkstra).

    When ``genres`` is given, every track between the start and goal must be in
    one of them; the start and goal themselves are exempt.
    """
    if start_id == goal_id:
        raise HTTPException(
            status_code=400,
            detail="Start and goal must be different tracks",
        )

    start = fetch_track(connection, start_id)
    goal = fetch_track(connection, goal_id)
    if start is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {start_id}")
    if goal is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {goal_id}")

    _require_mixable(start, "Start")
    _require_mixable(goal, "Goal")

    start_pk = fetch_internal_id(connection, start_id)
    goal_pk = fetch_internal_id(connection, goal_id)
    if start_pk is None or goal_pk is None:
        raise HTTPException(status_code=404, detail="Track is missing from the library")

    searcher = Nearest_Path(
        CandidateRetriver(str(DB_PATH)),
        start_pk,
        goal_pk,
        maximum_hops=max_hops,
        genres=[genre.strip() for genre in genres if genre.strip()],
    )
    searcher.calculate_path()
    path_pks = searcher.get_path()
    tracks = fetch_tracks_by_internal_ids(connection, path_pks)
    found = len(path_pks) > 0 and path_pks[-1] == goal_pk

    return {
        "found": found,
        "hops": max(len(tracks) - 1, 0) if found else 0,
        "cost": searcher.best_cost.get(goal_pk) if found else None,
        "start_id": start_id,
        "goal_id": goal_id,
        "genres": sorted(searcher.genres) if searcher.genres else [],
        "track_ids": [track["track_id"] for track in tracks] if found else [],
        "tracks": tracks if found else [],
    }


@app.get("/api/tracks/{track_id}/artwork", dependencies=[Depends(auth.require_media_user)])
def get_track_artwork(
    track_id: int,
    connection: sqlite3.Connection = Depends(get_connection),
) -> Response:
    """Album cover embedded in the track's own file."""
    path = fetch_audio_path(connection, track_id)
    if path is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {track_id}")

    artwork = extract_artwork(path)
    if artwork is None:
        raise HTTPException(status_code=404, detail="No artwork for this track")

    data, media_type = artwork
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=86400"},
    )


def _parse_range(range_header: str, file_size: int) -> tuple[int, int]:
    """Resolve an HTTP ``Range`` header to inclusive byte offsets."""
    match = RANGE_PATTERN.fullmatch(range_header.strip())
    if match is None:
        raise HTTPException(status_code=400, detail="Malformed Range header")

    raw_start, raw_end = match.groups()
    if raw_start == "" and raw_end == "":
        raise HTTPException(status_code=400, detail="Malformed Range header")

    if raw_start == "":
        # Suffix form: the last N bytes.
        length = int(raw_end)
        if length <= 0:
            raise HTTPException(status_code=416, detail="Unsatisfiable range")
        start = max(file_size - length, 0)
        end = file_size - 1
    else:
        start = int(raw_start)
        end = int(raw_end) if raw_end else file_size - 1

    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        raise HTTPException(status_code=416, detail="Unsatisfiable range")
    return start, end


def _iter_file(path: Path, start: int, length: int) -> Iterator[bytes]:
    with path.open("rb") as handle:
        handle.seek(start)
        remaining = length
        while remaining > 0:
            chunk = handle.read(min(STREAM_CHUNK_BYTES, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


@app.get("/api/tracks/{track_id}/audio", dependencies=[Depends(auth.require_media_user)])
def stream_track_audio(
    track_id: int,
    range_header: str | None = Header(default=None, alias="Range"),
    connection: sqlite3.Connection = Depends(get_connection),
) -> Response:
    """Stream the track's file from disk, honouring Range so seeking works."""
    path = fetch_audio_path(connection, track_id)
    if path is None:
        raise HTTPException(status_code=404, detail=f"Unknown track_id {track_id}")
    if not path.is_file():
        raise HTTPException(status_code=410, detail=f"Audio file missing: {path}")

    media_type = MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")

    file_size = path.stat().st_size

    if range_header is None:
        start, end = 0, file_size - 1
        status_code = 200
    else:
        start, end = _parse_range(range_header, file_size)
        status_code = 206

    length = end - start + 1
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(length),
        "Cache-Control": "no-cache",
    }
    if status_code == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    return StreamingResponse(
        _iter_file(path, start, length),
        status_code=status_code,
        media_type=media_type,
        headers=headers,
    )
