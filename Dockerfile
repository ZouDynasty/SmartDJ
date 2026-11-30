# SmartDJ library API for a web demo.
# Build:  docker build -t smartdj-api .
# Run:    docker run --rm -p 8000:8000 \
#           -e SUPABASE_URL=... \
#           -e MEDIA_TOKEN_SECRET=... \
#           -e CORS_ORIGINS=https://your-app.vercel.app \
#           -v "$PWD/data:/app/data:ro" \
#           -v "$PWD/demo-audio:/app/demo-audio:ro" \
#           smartdj-api
#
# Mount a prepared library.sqlite at /app/data/library.sqlite and audio files
# whose paths match the rows in that database (e.g. under /app/demo-audio).

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SMARTDJ_DB=/app/data/library.sqlite \
    PORT=8000

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-api.txt .
RUN pip install --no-cache-dir -r requirements-api.txt

COPY api/ api/
COPY ml/ ml/

RUN mkdir -p /app/data /app/demo-audio

EXPOSE 8000

# Railway / Render inject PORT; local default is 8000.
CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
