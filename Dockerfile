# Multi-stage build for Scio - AI Learning Hub

# uv binary for installing the backend dependencies from backend/uv.lock
FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

# Stage 1: Build frontend
FROM node:26-alpine AS frontend-builder

WORKDIR /app/frontend

# Copy package files
COPY frontend/package.json frontend/package-lock.json* ./

# Install dependencies
RUN npm ci

# Copy frontend source
COPY frontend/ .

# Build frontend with output
RUN echo "Starting frontend build..." && npm run build && echo "Frontend build completed successfully!"

# Stage 2: Python backend with frontend static files
FROM python:3.15-slim

# Set environment variables
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app

WORKDIR /app

# Install system dependencies for document parsing; curl runs Anthropic's
# official Claude Code installer (triggered from the web UI); tzdata lets
# TZ (e.g. Europe/Berlin) set the local study day
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    libmagic1 \
    curl \
    tzdata \
    && rm -rf /var/lib/apt/lists/*

# Claude subscription: the Claude Code CLI is NOT part of the image. It is
# installed on demand into this directory (mount it as a volume), together
# with its sign-in and self-updates.
ENV CLAUDE_CLI_HOME=/app/claude

# Install the backend dependencies exactly as locked in backend/uv.lock
# (no dev group) into /app/.venv, which is first on PATH.
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/app/.venv \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH=/app/.venv/bin:$PATH
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-cache

# Copy backend code
COPY backend/app ./app

# Copy built frontend from previous stage
COPY --from=frontend-builder /app/frontend/dist /app/static

# Directories for data and uploads, and a user without special rights for them.
# The image still starts as root, because folders of existing installations
# belong to root; the Compose template selects the user (see README.md,
# "Running without root").
RUN groupadd --gid 1000 scio \
    && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /app/claude \
        --shell /usr/sbin/nologin scio \
    && mkdir -p /app/data /app/uploads /app/claude \
    && chown scio:scio /app/data /app/uploads /app/claude

# Trust X-Forwarded-Proto/-For from any peer so the same-origin check on API
# writes sees the public https scheme behind a reverse proxy (Traefik, nginx,
# Caddy). Restrict to the proxy's IP/CIDR if port 8000 is reachable directly.
ENV FORWARDED_ALLOW_IPS=*

# Expose port
EXPOSE 8000

# Health check: /api/health answers 503 when the database does not respond.
# The start period leaves time to copy a large database before an update.
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --start-interval=2s --retries=3 \
    CMD ["python", "-c", "import http.client, sys; c = http.client.HTTPConnection('127.0.0.1', 8000, timeout=8); c.request('GET', '/api/health'); sys.exit(c.getresponse().status != 200)"]

# Run the application
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

