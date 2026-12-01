"""Folder-scan library ingest when no Rekordbox XML is available.

Reads tags from audio files under a music folder, assigns stable ``track_id``
values, then optionally runs the same analysis path used after a Rekordbox
import so missing BPM / key / genre / energy are filled in.
"""

from __future__ import annotations

import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any

from extract_tags import (
    SUPPORTED_EXTENSIONS,
    connect_db,
    extract_tags,
    find_audio_files,
)


def stable_track_id(file_path: str) -> int:
    """Positive 31-bit id derived from the absolute path (stable across re-imports)."""
    value = zlib.crc32(file_path.encode("utf-8")) & 0x7FFFFFFF
    return value or 1


def _upsert_tagged_track(connection: Any, file_path: Path) -> None:
    tags = extract_tags(file_path)
    path_text = str(file_path)
    track_id = stable_track_id(path_text)
    payload = {
        "track_id": track_id,
        "file_path": path_text,
        "title": tags.title,
        "artist": tags.artist,
        "duration": tags.duration,
        "bpm": tags.bpm,
        "key": tags.key,
        "camelot_key": tags.camelot_key,
        "genre": tags.genre,
        "kind": file_path.suffix.lstrip(".").upper() or None,
        "size": file_path.stat().st_size if file_path.is_file() else None,
    }
    existing = connection.execute(
        "SELECT id FROM tracks WHERE track_id = ? OR file_path = ?",
        (track_id, path_text),
    ).fetchone()
    if existing is None:
        connection.execute(
            """
            INSERT INTO tracks (
                track_id, file_path, title, artist, duration, bpm, "key",
                camelot_key, genre, kind, size
            ) VALUES (
                :track_id, :file_path, :title, :artist, :duration, :bpm, :key,
                :camelot_key, :genre, :kind, :size
            )
            """,
            payload,
        )
        return
    connection.execute(
        """
        UPDATE tracks SET
            track_id = :track_id,
            file_path = :file_path,
            title = :title,
            artist = :artist,
            duration = :duration,
            bpm = COALESCE(:bpm, bpm),
            "key" = COALESCE(:key, "key"),
            camelot_key = COALESCE(:camelot_key, camelot_key),
            genre = COALESCE(:genre, genre),
            kind = COALESCE(:kind, kind),
            size = COALESCE(:size, size)
        WHERE id = :id
        """,
        {**payload, "id": int(existing[0])},
    )


def _analyze_missing(connection: Any, on_progress: Callable[[int, int], None] | None) -> dict[str, int]:
    from detect_missing import apply_updates, detect_missing_fields, load_tracks_needing_analysis

    tracks = load_tracks_needing_analysis(connection)
    stats = {
        "analyzed": 0,
        "imputed_bpm": 0,
        "imputed_key": 0,
        "imputed_genre": 0,
        "computed_energy": 0,
        "missing_file": 0,
    }
    total = len(tracks)
    for index, row in enumerate(tracks, start=1):
        if on_progress is not None:
            on_progress(index, total)
        path = Path(row["file_path"])
        if not path.is_file():
            stats["missing_file"] += 1
            continue
        updates = detect_missing_fields(path, row)
        if not updates:
            continue
        apply_updates(connection, row["file_path"], updates)
        stats["analyzed"] += 1
        if "bpm" in updates:
            stats["imputed_bpm"] += 1
        if "camelot_key" in updates or "key" in updates:
            stats["imputed_key"] += 1
        if "genre" in updates:
            stats["imputed_genre"] += 1
        if "energy_score" in updates:
            stats["computed_energy"] += 1
        if stats["analyzed"] % 10 == 0:
            connection.commit()
    connection.commit()
    return stats


def ingest_from_folder(
    music_root: Path,
    db_path: Path,
    *,
    skip_audio: bool = False,
    analyze_only: bool = False,
    on_progress: Callable[[int, int], None] | None = None,
) -> dict[str, int]:
    """Scan ``music_root`` into SQLite.

    ``skip_audio`` writes tags only. ``analyze_only`` skips the folder scan and
    fills missing BPM / key / genre / energy for rows already in the database.
    """
    root = music_root.expanduser().resolve()
    stats = {
        "files": 0,
        "upserted": 0,
        "unchanged": 0,
        "analyzed": 0,
        "imputed_bpm": 0,
        "imputed_key": 0,
        "imputed_genre": 0,
        "computed_energy": 0,
        "missing_file": 0,
        "skipped_unsupported": 0,
    }

    with connect_db(db_path) as connection:
        if analyze_only:
            analysis = _analyze_missing(connection, on_progress)
            stats.update(analysis)
            return stats

        files = find_audio_files(root)
        stats["files"] = len(files)
        if not files:
            return stats

        total = len(files)
        for index, path in enumerate(files, start=1):
            if on_progress is not None:
                on_progress(index, total)
            if path.suffix.lower() not in SUPPORTED_EXTENSIONS:
                stats["skipped_unsupported"] += 1
                continue
            _upsert_tagged_track(connection, path.resolve())
            stats["upserted"] += 1
            if stats["upserted"] % 25 == 0:
                connection.commit()
        connection.commit()

        if skip_audio:
            return stats

        analysis = _analyze_missing(connection, on_progress)
        stats.update(analysis)
    return stats


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(
        description="Scan a music folder into the SmartDJ SQLite library."
    )
    parser.add_argument("music_root", type=Path, help="Folder of audio files (searched recursively).")
    parser.add_argument(
        "--db",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "data" / "library.sqlite",
        help="SQLite database path.",
    )
    parser.add_argument(
        "--skip-audio",
        action="store_true",
        help="Write tags only; skip BPM / key / genre / energy analysis.",
    )
    args = parser.parse_args(argv)
    stats = ingest_from_folder(
        args.music_root, args.db, skip_audio=args.skip_audio
    )
    print(
        f"Upserted {stats['upserted']} of {stats['files']} files "
        f"(analyzed={stats['analyzed']}, missing={stats['missing_file']})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
