#!/bin/sh
# Rave demo: build the seed snapshot, reset to it, guard the disk.
#
#   ./demo.sh seed     generate the made-up mailbox, start the demo, fill Rave
#                      (contacts, calendar, search index) and take the snapshot
#   ./demo.sh reset    stop Rave and Dovecot, put the snapshot back, start again
#   ./demo.sh guard    reset early when the live state or the disk is too full
#   ./demo.sh up|down  start or stop the demo (docker compose)
#
# Settings come from .env next to this script (see .env.example). The state
# lives in DEMO_STATE (default ./state): live/ is mounted into the
# containers, snapshot/ is what `reset` restores. File operations on it run
# in a throwaway container (the files belong to the containers' users), so
# this script needs Docker but not root.
set -eu
cd "$(dirname "$0")"
[ -f .env ] && set -a && . ./.env && set +a

STATE=${DEMO_STATE:-./state}
mkdir -p "$STATE"
STATE=$(cd "$STATE" && pwd)
PROXY_NETWORK=${DEMO_PROXY_NETWORK:-rave-demo-proxy}
PYTHON_IMAGE=${SEED_PYTHON_IMAGE:-python:3.13-alpine}
DEMO_USER=${DEMO_USER:-alex@example.com}
HELPER_IMAGE=${DOVECOT_IMAGE:-dovecot/dovecot:2.4.5-root}
MAX_STATE_MB=${DEMO_MAX_STATE_MB:-1024}
MIN_FREE_MB=${DEMO_MIN_FREE_MB:-2048}

compose() { docker compose -f compose.yml ${DEMO_COMPOSE_EXTRA:-} "$@"; }

# Run a shell command as root on the state directory, without network.
on_state() { docker run --rm --network none -v "$STATE:/state" --entrypoint sh "$HELPER_IMAGE" -c "$1"; }

user_dir() {
  domain=${DEMO_USER#*@}
  local=${DEMO_USER%@*}
  echo "vmail/$(echo "$domain" | tr 'A-Z' 'a-z')/$(echo "$local" | tr 'A-Z' 'a-z')"
}

seed() {
  out="$STATE/build"
  # Containers keep a removed directory mounted: stop them before replacing it.
  compose stop rave dovecot >/dev/null 2>&1 || true
  on_state 'rm -rf /state/build /state/live && mkdir -p /state/build && chown '"$(id -u):$(id -g)"' /state/build'
  python3 seed/generate.py --out "$out" --user "$DEMO_USER" --name "${DEMO_NAME:-Alex Morgan}" \
    --seed "${DEMO_SEED:-42}" ${DEMO_END_DATE:+--end-date "$DEMO_END_DATE"}
  dir=$(user_dir)
  on_state "mkdir -p /state/live/data /state/live/$dir && cp -a /state/build/Maildir /state/live/$dir/ \
    && chown -R 1000:1000 /state/live/vmail && chmod -R go-rwx /state/live/vmail"
  compose up -d dovecot rave
  # The API part runs on the proxy network (Rave has no published port).
  docker run --rm --network "$PROXY_NETWORK" -v "$PWD/seed:/seed:ro" -v "$out:/build:ro" "$PYTHON_IMAGE" \
    python3 -I /seed/seed_api.py --url http://rave:3001 --dir /build --name "${DEMO_NAME:-Alex Morgan}"
  compose stop rave dovecot
  on_state 'rm -rf /state/snapshot /state/build && cp -a /state/live /state/snapshot'
  compose up -d
  echo "Snapshot taken: $(du -sh "$STATE/snapshot" 2>/dev/null | cut -f1)"
}

reset() {
  [ -d "$STATE/snapshot" ] || { echo "No snapshot yet: run ./demo.sh seed first" >&2; exit 1; }
  compose stop rave dovecot
  on_state 'rm -rf /state/live && cp -a /state/snapshot /state/live'
  compose up -d
  echo "Reset to the snapshot at $(date -u +%FT%TZ)"
}

guard() {
  used=$(du -sm "$STATE/live" 2>/dev/null | cut -f1 || echo 0)
  free=$(df -Pm "$STATE" | awk 'NR==2 {print $4}')
  if [ "${used:-0}" -gt "$MAX_STATE_MB" ] || [ "${free:-0}" -lt "$MIN_FREE_MB" ]; then
    echo "Demo state ${used} MB (max $MAX_STATE_MB), disk free ${free} MB (min $MIN_FREE_MB): resetting"
    reset
  fi
}

case ${1:-} in
  seed) seed ;;
  reset) reset ;;
  guard) guard ;;
  up) compose up -d ;;
  down) compose down ;;
  *) sed -n '2,13p' "$0"; exit 2 ;;
esac
