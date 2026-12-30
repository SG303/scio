#!/usr/bin/env bash
# Docker smoke test: builds the image and starts it with an empty database,
# without API keys and AI calls:
# - as it is, checking health, the app version, the web page and that it runs
#   without root and is closed without signing in;
# - hardened like docker-compose.yml.template: healthy, creates the account with
#   the setup code, saves, keeps data and sign-in over a restart, and refuses
#   folders it cannot write to.
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="scio:smoke"
NAME="scio-smoke"
VOLUMES=("$NAME-data" "$NAME-uploads" "$NAME-claude")
HARDENED=(
	--user 1000:1000 --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true
	-v "$NAME-data:/app/data" -v "$NAME-uploads:/app/uploads" -v "$NAME-claude:/app/claude"
)

COOKIES=""

cleanup() {
	rm -f "$COOKIES"
	docker rm -f -v "$NAME" >/dev/null 2>&1 || true
	docker volume rm "${VOLUMES[@]}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
	echo "FAIL: $*" >&2
	docker logs "$NAME" >&2 || true
	exit 1
}

# start [docker run options...]: a free port on the loopback interface. The
# volumes belong to this test, so no user data is touched.
start() {
	docker rm -f -v "$NAME" >/dev/null 2>&1 || true
	docker run -d --name "$NAME" -p 127.0.0.1::8000 "$@" "$IMAGE" >/dev/null
}

wait_healthy() {
	local status
	for _ in $(seq 1 60); do
		status="$(docker inspect -f '{{.State.Health.Status}}' "$NAME")"
		if [ "$status" = healthy ]; then
			base="http://$(docker port "$NAME" 8000/tcp)"
			return
		fi
		sleep 1
	done
	fail "the container is '$status' instead of healthy after 60 attempts"
}

# api PATH [curl options...]: like a browser that is signed in
api() {
	local path="$1"
	shift
	curl -fsS --max-time 5 -b "$COOKIES" -c "$COOKIES" -H "Origin: $base" \
		-H 'Content-Type: application/json' "$@" "$base/api$path"
}

docker build -t "$IMAGE" .
cleanup
COOKIES="$(mktemp)"

start
wait_healthy
echo "ok: the container is healthy"

expected="$(cat backend/app/VERSION)"
health="$(curl -fsS --max-time 5 "$base/api/health")" || fail "/api/health failed"
[ "$(jq -r '"\(.status) \(.version)"' <<<"$health")" = "ok $expected" ] ||
	fail "/api/health answers $health, expected version $expected"
echo "ok: app version is $expected"

page="$(curl -fsS --max-time 5 "$base/")" || fail "the web page failed"
grep -q '<div id="root">' <<<"$page" || fail "/ does not serve the frontend"
echo "ok: / serves the frontend"

[ "$(docker exec "$NAME" id -u)" = 1000 ] || fail "the image runs as root"
status="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$base/api/subjects")"
[ "$status" = 401 ] || fail "/api/subjects answers $status without signing in"
echo "ok: runs without root and is closed without signing in"

start "${HARDENED[@]}"
wait_healthy
# From stdin, so that the code never shows in a process list
docker exec "$NAME" cat /app/data/setup-code |
	jq -R '{code: ., username: "smoke", password: "smoke-test-password"}' |
	api /auth/setup -d @- >/dev/null || fail "the account could not be created"
api /subjects -d '{"title":"Smoke test"}' >/dev/null || fail "saving failed in the hardened container"
start "${HARDENED[@]}"
wait_healthy
subjects="$(api /subjects)" || fail "/api/subjects failed, or the sign-in did not survive a restart"
[ "$(jq -r '.[].title' <<<"$subjects")" = "Smoke test" ] || fail "the data did not survive a restart"
echo "ok: runs hardened, keeps its data and the sign-in"

docker run --rm --user root -v "$NAME-data:/data" --entrypoint chown "$IMAGE" -R root:root /data
start "${HARDENED[@]}"
code="$(timeout 60 docker wait "$NAME")" || fail "Scio runs although it cannot save"
[ "$code" != 0 ] || fail "Scio stopped without an error"
# Not piped: grep -q stops reading at the first match, and pipefail would then
# report the interrupted docker logs as an error
logs="$(docker logs "$NAME" 2>&1)"
grep -q "cannot write to /app/data" <<<"$logs" || fail "no message about the folder"
echo "ok: refuses folders it cannot write to"
echo "Docker smoke test passed"
