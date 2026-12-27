#!/usr/bin/env bash
# Docker smoke test: builds the image, starts it with an empty database and
# checks the health endpoint, the app version and the web page. Runs without
# API keys and makes no AI calls.
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="scio:smoke"
NAME="scio-smoke"

cleanup() {
	docker rm -f -v "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
	echo "FAIL: $*" >&2
	docker logs "$NAME" >&2 || true
	exit 1
}

docker build -t "$IMAGE" .
cleanup

# A free port on the loopback interface; no volumes, so no user data is touched.
docker run -d --name "$NAME" -p 127.0.0.1::8000 "$IMAGE" >/dev/null
base="http://$(docker port "$NAME" 8000/tcp)"

healthy=0
for _ in $(seq 1 60); do
	if curl -fs --max-time 5 "$base/api/health" 2>/dev/null | grep -q '"status":"healthy"'; then
		healthy=1
		break
	fi
	sleep 1
done
[ "$healthy" = 1 ] || fail "/api/health did not answer within 60 attempts"
echo "ok: /api/health reports healthy"

expected="$(cat backend/app/VERSION)"
actual="$(curl -fsS --max-time 5 "$base/openapi.json" | jq -r .info.version)" || fail "/openapi.json failed"
[ "$actual" = "$expected" ] || fail "app version is $actual, expected $expected"
echo "ok: app version is $actual"

page="$(curl -fsS --max-time 5 "$base/")" || fail "the web page failed"
grep -q '<div id="root">' <<<"$page" || fail "/ does not serve the frontend"
echo "ok: / serves the frontend"
echo "Docker smoke test passed"
