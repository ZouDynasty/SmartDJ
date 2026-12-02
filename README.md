# SmartDJ

Local DJ set builder. Serves your music library from SQLite, streams files from disk, and helps you build sets that mix well (BPM, key, energy, genre).

FastAPI backend + Vite/React UI. Google sign-in and saved sets go through Supabase; audio stays on your machine.

## What it does

- Browse and search your library (genre filters, ratings, resizable columns)
- Rank tracks that mix with a selected one (**Mixing preferences** in Settings)
- Check transitions between two tracks; add bridge tracks if needed
- Build an ordered set or unordered playlists; save them to your account
- Graph BPM / energy / key across the set
- Play audio with seek, shuffle, skip (macOS media keys work too)

## Setup

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd frontend && npm install && cd ..
cp .env.example .env
cp frontend/.env.example frontend/.env.local
```

Fill in both env files, then:

```bash
./run.sh
```

UI: [http://localhost:5173/](http://localhost:5173/) · API: `http://localhost:8000/api`

Or run them separately (API must start from the project root):

```bash
.venv/bin/python -m uvicorn api.main:app --reload --port 8000
cd frontend && npm run dev
```

Needs Python 3.11+, Node 20+, and a Supabase project with Google OAuth.

### Env

**`.env`**
- `SUPABASE_URL` — project URL (token verification)
- `MEDIA_TOKEN_SECRET` — for signed audio/artwork URLs  
  `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`

**`frontend/.env.local`**
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (anon/publishable key only, not service-role)

### Supabase / Google

1. Create the project. Add `saved_sets` (`id`, `user_id` → `auth.users`, `name`, `track_ids`, `saved_at`) with RLS so users only see their rows. Run `supabase/playlists.sql` for playlists.
2. Google Cloud: OAuth **Web** client. Origin `http://localhost:5173`; redirect URI = Supabase’s Google callback.
3. Supabase → Auth → Google: paste client ID/secret. Site URL `http://localhost:5173`, redirect `http://localhost:5173/**`.
4. Restart both servers.

## Library

First sign-in asks for paths (saved in `data/settings.json`, local only):

- **Music folder** (required) — where the audio lives
- **Rekordbox XML** (optional) — File → Export Collection. Skip it and we scan the folder and fill missing BPM/key/genre/energy from the files

macOS gets a Browse button; elsewhere paste an absolute path (`~/…` works). Import is two passes (catalog, then analysis) and can run in the background. Re-open from **Settings → Library setup**.

DB default: `data/library.sqlite` (`SMARTDJ_DB` to override).

### CLI

```bash
.venv/bin/python audio_extraction/ingest_rekordbox.py /path/to/rekordbox.xml
.venv/bin/python audio_extraction/ingest_folder.py /path/to/music
.venv/bin/python audio_extraction/detect_missing.py --apply
.venv/bin/python audio_extraction/relink_audio.py --apply
.venv/bin/python audio_extraction/recompute_energy.py
```

Rekordbox flags: `--dry-run`, `--skip-audio`, `--force-audio`. Labeling: `LABELING.md`.

## Layout

```
api/                 FastAPI
audio_extraction/    ingest + analysis
frontend/            UI
ml/                  mix ranking / paths
supabase/            SQL
data/                sqlite + settings (gitignored)
```
