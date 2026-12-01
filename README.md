# SmartDJ

SmartDJ is a local DJ set builder. It indexes your music library in SQLite, streams audio from disk, and helps you assemble sets with compatible transitions based on BPM, key, energy, and genre.

The app is split into a FastAPI library server, a React (Vite) studio UI, and Supabase-backed Google sign-in for accounts and saved sets. Your audio files and catalog database remain on the machine running the API.

## Features

### Track library
- Searchable, sortable catalog: title, artist, genre, BPM, key, energy, and rating
- Genre filters for the table and for bridge-track search
- Resizable columns (double-click a column edge to auto-fit)
- Compatibility ranking against a selected track, with adjustable mixing weights in **Account → Mixing preferences**
- Add tracks by double-click, **Add**, or drag-and-drop into the set

### Transition check
- Two player slots (Track A / Track B) for comparing a mix
- Plain-language verdict (**Great match**, **Doable**, **Risky mix**) with BPM, key, and energy deltas
- **Add bridge tracks** inserts the shortest compatible path between the two slots (honoring genre filters when set)

### Set builder
- Ordered set queue with drag reorder, remove, and clear
- Save and reload sets in your Supabase account
- Playlists for unordered collections (create, rename, load, or merge into the queue)

### Set flow
- Trajectory chart for BPM, energy, and key across the set
- View filters, zoom, and hover linking between the chart and queue cards

### Playback
- Streaming player with seek, volume, shuffle, and skip
- macOS media keys and Now Playing support when available

## Requirements

- Python 3.11+ (3.12 recommended)
- Node.js 20+
- A Supabase project with Google OAuth enabled
- A local music folder (Rekordbox XML export optional)

## Quick start

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd frontend && npm install && cd ..
cp .env.example .env
cp frontend/.env.example frontend/.env.local
```

Fill in the environment files (see [Configuration](#configuration)), then start both services:

```bash
./run.sh
```

Open [http://localhost:5173/](http://localhost:5173/).

`./run.sh` starts the API on port `8000` and the Vite app on port `5173`, verifies that `.venv` and `frontend/node_modules` exist, and stops both processes on Ctrl-C.

To run the services separately:

```bash
# API — must be started from the project root
.venv/bin/python -m uvicorn api.main:app --reload --port 8000

# Frontend
cd frontend && npm run dev
```

By default the UI calls `http://localhost:8000/api`, and the API allows CORS from `http://localhost:5173` and `http://127.0.0.1:5173`. The library database defaults to `data/library.sqlite` (override with `SMARTDJ_DB`).

## Configuration

### API (`.env`)

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL used to verify access tokens |
| `MEDIA_TOKEN_SECRET` | Secret for signed audio and artwork URLs |

Generate a media secret with:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

### Frontend (`frontend/.env.local`)

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Same Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase **anon** / publishable key (never the service-role key) |

### Supabase and Google OAuth

1. Create a Supabase project.
2. In the SQL Editor, create `public.saved_sets` (`id uuid`, `user_id uuid` referencing `auth.users`, `name text`, `track_ids integer[]`, `saved_at timestamptz`) with row-level security so users can only access their own rows. Run `supabase/playlists.sql` for `public.playlists`.
3. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create a **Web application** OAuth client. Add `http://localhost:5173` as an authorized JavaScript origin, and add the Supabase Google callback URL under authorized redirect URIs.
4. Enable the Google provider in Supabase (**Authentication → Providers**) with that client ID and secret.
5. Under **Authentication → URL Configuration**, set the Site URL to `http://localhost:5173` and allow `http://localhost:5173/**` as a redirect URL.
6. Restart the API and frontend after updating environment variables.

Sessions persist in the browser. Sets saved locally before Supabase was introduced are imported into the account on first sign-in.

## Library setup

On first sign-in, SmartDJ prompts for library paths. Paths are stored in `data/settings.json` on this machine only (gitignored).

| Field | Required | Description |
| --- | --- | --- |
| **Music folder** | Yes | Root folder of your audio files. Used for playback and for resolving moved files. |
| **Rekordbox XML** | No | Optional export from Rekordbox (**File → Export Collection in xml format**). When omitted, SmartDJ scans the music folder and imputes missing BPM, key, genre, and energy from the audio. |

On macOS, **Browse…** opens a native Finder dialog through the API. On other platforms, paste an absolute path into the field.

Import runs in two background passes:

1. Write track metadata so the catalog appears quickly.
2. Analyze audio for energy and any missing BPM, key, or genre.

Progress is shown in the UI. Reopen setup any time from **Account → Library setup**. Re-imports are incremental.

## Library maintenance (CLI)

With a Rekordbox export:

```bash
.venv/bin/python audio_extraction/ingest_rekordbox.py /path/to/rekordbox.xml
```

| Flag | Effect |
| --- | --- |
| `--dry-run` | Preview skip / update / analyze counts |
| `--skip-audio` | Write XML metadata only |
| `--force-audio` | Re-analyze every track |

Folder-only ingest and analysis:

```bash
# Scan a music folder (tags + stable track IDs; analysis unless --skip-audio)
.venv/bin/python audio_extraction/ingest_folder.py /path/to/music

# Fill missing BPM / key / genre / energy for rows already in the database
.venv/bin/python audio_extraction/detect_missing.py --apply

# Relink converted siblings (e.g. FLAC → MP3)
.venv/bin/python audio_extraction/relink_audio.py --apply

# Rebuild energy scores
.venv/bin/python audio_extraction/recompute_energy.py
```

For mix-transition labeling, see `LABELING.md`.

## Project layout

```
api/                 FastAPI library, auth, setup, and streaming
audio_extraction/    Ingest, tagging, and audio analysis
frontend/            Vite + React studio UI
ml/                  Compatibility ranking and mix-path logic
supabase/            SQL helpers for playlists and related schema
data/                Local SQLite library and settings (gitignored)
```
