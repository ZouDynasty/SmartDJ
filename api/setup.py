"""First-run library setup: pick a music folder (and optionally a Rekordbox XML).

The import runs on a background thread in two passes. The first writes track
rows so the catalog appears quickly; the second analyzes audio for energy and
any missing BPM / key / genre. With a Rekordbox XML, metadata comes from the
export; without one, the music folder is scanned and missing fields are imputed.
"""

from __future__ import annotations

import logging
import subprocess
import sys
import threading
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from api import auth
from api.library import DB_PATH
from api.settings import load_settings, update_settings

logger = logging.getLogger(__name__)

_AUDIO_EXTRACTION_DIR = Path(__file__).resolve().parent.parent / "audio_extraction"

router = APIRouter(
    prefix="/api/setup",
    tags=["setup"],
    dependencies=[Depends(auth.require_user)],
)


class SetupRequest(BaseModel):
    music_root: str
    #: Optional. Empty / omitted / null → scan the music folder and impute missing fields.
    rekordbox_xml: str = Field(default="")

    @field_validator("rekordbox_xml", mode="before")
    @classmethod
    def _coerce_xml(cls, value: object) -> str:
        if value is None:
            return ""
        return str(value)


class BrowseRequest(BaseModel):
    kind: Literal["xml", "folder"]


class ImportCancelled(Exception):
    """Raised from progress callbacks when the user cancels the running job."""


@dataclass
class ImportJob:
    state: Literal["idle", "running", "done", "error", "cancelled"] = "idle"
    #: ``tracks`` writes metadata; ``analysis`` runs the audio passes.
    phase: Literal["tracks", "analysis"] | None = None
    done: int = 0
    total: int = 0
    message: str | None = None
    #: ISO timestamps so the UI can show elapsed time without its own clock drift.
    started_at: str | None = None
    phase_started_at: str | None = None


_job = ImportJob()
_job_lock = threading.Lock()
_cancel = threading.Event()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _update_job(**values: Any) -> None:
    with _job_lock:
        for name, value in values.items():
            setattr(_job, name, value)


def _check_cancel() -> None:
    if _cancel.is_set():
        raise ImportCancelled()


def _on_progress(done: int, total: int) -> None:
    _check_cancel()
    _update_job(done=done, total=total)


def _begin_phase(phase: Literal["tracks", "analysis"]) -> None:
    _check_cancel()
    _update_job(phase=phase, done=0, total=0, phase_started_at=_now_iso())


def _status() -> dict[str, Any]:
    settings = load_settings()
    database_exists = DB_PATH.exists()
    with _job_lock:
        job = asdict(_job)
    return {
        "configured": bool(
            settings.get("music_root")
            and settings.get("imported_at")
            and database_exists
        ),
        "database_exists": database_exists,
        # Once true, the setup dialog no longer opens by itself on page load.
        "seen": bool(settings.get("setup_seen")),
        "browse_available": sys.platform == "darwin",
        "rekordbox_xml": settings.get("rekordbox_xml"),
        "music_root": settings.get("music_root"),
        "imported_at": settings.get("imported_at"),
        "job": job,
    }


#: Example paths shown in the UI — treat as blank if submitted unchanged.
_PLACEHOLDER_PATHS = {
    "/Users/you/Documents/rekordbox.xml",
    "/Users/you/Music/DJ",
    "~/Documents/rekordbox.xml",
    "~/Music/DJ",
}


def _clean_path(raw: str) -> Path:
    """Resolve a pasted path, including common macOS shortcuts.

    Accepts ``~/…`` and bare ``/Documents/…`` / ``/Music/…`` pastes that omit
    ``/Users/<name>``.
    """
    text = raw.strip().strip("\"'")
    path = Path(text).expanduser()
    if path.exists():
        return path
    # "/Documents/Edit Stems" → "/Users/<you>/Documents/Edit Stems"
    under_home = Path.home() / str(path).lstrip("/")
    if under_home.exists():
        return under_home
    return path


def _optional_xml(raw: str | None) -> Path | None:
    if raw is None or not raw.strip() or raw.strip() in _PLACEHOLDER_PATHS:
        return None
    path = _clean_path(raw)
    if not path.is_file():
        raise HTTPException(
            status_code=400,
            detail=(
                f"Rekordbox XML not found: {path}. "
                "Paste the full path (e.g. /Users/you/Documents/rekordbox.xml), "
                "or leave the field blank to scan the music folder only."
            ),
        )
    with path.open("rb") as handle:
        head = handle.read(4096)
    if b"DJ_PLAYLISTS" not in head:
        raise HTTPException(
            status_code=400,
            detail=(
                "That file is not a Rekordbox collection export. In Rekordbox, "
                "use File → Export Collection in xml format."
            ),
        )
    return path.resolve()


def _validate_folder(raw: str) -> Path:
    if not raw.strip() or raw.strip() in _PLACEHOLDER_PATHS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Music folder is required. Paste an absolute path such as "
                f"{Path.home() / 'Documents' / 'Edit Stems'}."
            ),
        )
    path = _clean_path(raw)
    if not path.is_dir():
        example = Path.home() / "Documents" / "Edit Stems"
        raise HTTPException(
            status_code=400,
            detail=(
                f"Music folder not found: {path}. "
                f"Paste a full path such as {example} or ~/Documents/Edit Stems."
            ),
        )
    return path.resolve()


def _finish_cancelled(tracks_message: str) -> None:
    _update_job(
        state="cancelled",
        phase=None,
        message=(
            f"{tracks_message} Analysis was cancelled — you can resume later "
            "from Library setup."
        ),
    )


def _run_xml_import(xml_path: Path) -> None:
    tracks = 0
    try:
        if str(_AUDIO_EXTRACTION_DIR) not in sys.path:
            sys.path.insert(0, str(_AUDIO_EXTRACTION_DIR))
        from ingest_rekordbox import ingest_library

        _begin_phase("tracks")
        stats = ingest_library(
            xml_path, DB_PATH, skip_audio=True, on_progress=_on_progress
        )
        update_settings(imported_at=datetime.now(timezone.utc).isoformat())
        tracks = stats["unchanged"] + stats["upserted"]

        _begin_phase("analysis")
        stats = ingest_library(xml_path, DB_PATH, on_progress=_on_progress)
        missing = stats["missing_file"]
        message = f"Imported {tracks} tracks."
        if missing:
            message += f" {missing} audio files could not be found."
        _update_job(state="done", phase=None, message=message)
    except ImportCancelled:
        _finish_cancelled(f"Imported {tracks} tracks." if tracks else "Import stopped.")
    except Exception as error:
        logger.exception("Library import failed")
        _update_job(state="error", phase=None, message=str(error) or type(error).__name__)


def _run_folder_import(music_root: Path) -> None:
    tracks = 0
    try:
        if str(_AUDIO_EXTRACTION_DIR) not in sys.path:
            sys.path.insert(0, str(_AUDIO_EXTRACTION_DIR))
        from ingest_folder import ingest_from_folder

        _begin_phase("tracks")
        stats = ingest_from_folder(
            music_root, DB_PATH, skip_audio=True, on_progress=_on_progress
        )
        update_settings(imported_at=datetime.now(timezone.utc).isoformat())
        tracks = stats["upserted"]
        if tracks == 0:
            _update_job(
                state="error",
                phase=None,
                message=(
                    f"No supported audio files found in {music_root}. "
                    "Looked for mp3, m4a, wav, aiff, and flac."
                ),
            )
            return

        _begin_phase("analysis")
        stats = ingest_from_folder(
            music_root,
            DB_PATH,
            analyze_only=True,
            on_progress=_on_progress,
        )
        message = f"Imported {tracks} tracks from the music folder."
        missing = stats.get("missing_file", 0)
        if missing:
            message += f" {missing} audio files could not be analyzed."
        _update_job(state="done", phase=None, message=message)
    except ImportCancelled:
        _finish_cancelled(
            f"Imported {tracks} tracks from the music folder."
            if tracks
            else "Import stopped."
        )
    except Exception as error:
        logger.exception("Folder library import failed")
        _update_job(state="error", phase=None, message=str(error) or type(error).__name__)


@router.get("")
def get_setup() -> dict[str, Any]:
    return _status()


@router.post("")
def start_setup(request: SetupRequest) -> dict[str, Any]:
    """Save paths and start importing. Music folder is required; XML is optional."""
    music_root = _validate_folder(request.music_root)
    xml_path = _optional_xml(request.rekordbox_xml)
    with _job_lock:
        if _job.state == "running":
            raise HTTPException(status_code=409, detail="A library import is already running.")
        _cancel.clear()
        started = _now_iso()
        for name, value in asdict(
            ImportJob(
                state="running",
                phase="tracks",
                started_at=started,
                phase_started_at=started,
            )
        ).items():
            setattr(_job, name, value)
    update_settings(
        rekordbox_xml=str(xml_path) if xml_path is not None else None,
        music_root=str(music_root),
        setup_seen=True,
    )
    if xml_path is not None:
        target = _run_xml_import
        args: tuple[Any, ...] = (xml_path,)
    else:
        target = _run_folder_import
        args = (music_root,)
    threading.Thread(
        target=target, args=args, name="library-import", daemon=True
    ).start()
    return _status()


@router.post("/cancel")
def cancel_setup() -> dict[str, Any]:
    """Ask the running import to stop after the current track.

    Tracks already written stay in the library. Analysis that has not finished
    can be resumed by running Library setup again.
    """
    with _job_lock:
        if _job.state != "running":
            raise HTTPException(status_code=409, detail="No library import is running.")
    _cancel.set()
    return _status()


@router.post("/seen")
def mark_setup_seen() -> dict[str, Any]:
    """Remember that the setup dialog was shown so it only opens by itself once."""
    update_settings(setup_seen=True)
    return _status()


_BROWSE_SCRIPTS = {
    "xml": (
        'POSIX path of (choose file with prompt "Choose your Rekordbox XML export" '
        'of type {"public.xml", "xml"})'
    ),
    "folder": (
        'POSIX path of (choose folder with prompt "Choose the folder that holds your music files")'
    ),
}


@router.post("/browse")
def browse(request: BrowseRequest) -> dict[str, str | None]:
    """Open the native macOS picker on this machine. ``path`` is null on cancel.

    A browser folder picker never reveals the absolute path, so on macOS the
    API asks Finder instead. Elsewhere, paste the path into the setup form.
    """
    if sys.platform != "darwin":
        raise HTTPException(
            status_code=501,
            detail="Browse is only available on macOS. Paste the absolute path into the field instead.",
        )
    try:
        result = subprocess.run(
            ["osascript", "-e", "activate", "-e", _BROWSE_SCRIPTS[request.kind]],
            capture_output=True,
            text=True,
            timeout=600,
        )
    except subprocess.TimeoutExpired:
        return {"path": None}
    if result.returncode != 0:
        if "-128" in result.stderr:
            return {"path": None}
        raise HTTPException(
            status_code=500,
            detail=result.stderr.strip() or "Could not open the file picker.",
        )
    path = result.stdout.strip()
    if len(path) > 1:
        path = path.rstrip("/")
    return {"path": path or None}
