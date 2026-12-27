#!/usr/bin/env bash
# Compares pages and open overlays with the images in frontend/e2e/screenshots.
# The browser runs in Playwright's Docker image, so fonts and rendering are the
# same on every machine; Scio and the tests run on the host.
# Arguments go to Playwright, e.g. --update-snapshots or -g dashboard.
set -euo pipefail

cd "$(dirname "$0")/../frontend"

NAME="scio-visual-browser"
PORT=18909
version="$(node -p "require('@playwright/test/package.json').version")"

cleanup() {
	docker rm -f "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

npx vite build --logLevel warn

docker run -d --name "$NAME" --init --user pwuser --network host --ipc host \
	-v "$PWD/node_modules:/playwright/node_modules:ro" -w /playwright \
	"mcr.microsoft.com/playwright:v$version-noble" \
	node node_modules/playwright/cli.js run-server --host 127.0.0.1 --port "$PORT" >/dev/null

for _ in $(seq 1 30); do
	if curl -s -o /dev/null "http://127.0.0.1:$PORT"; then
		break
	fi
	sleep 0.5
done

PW_TEST_CONNECT_WS_ENDPOINT="ws://127.0.0.1:$PORT/" npx playwright test --project='visual-*' "$@"
