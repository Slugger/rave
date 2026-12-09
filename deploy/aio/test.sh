#!/usr/bin/env bash
# End-to-end test of the Rave all-in-one image (deploy/aio). Runs it the way
# Unraid and TrueNAS do (docker run, one host folder on /data, settings as
# environment variables, empty fields passed as VAR=""), next to a fake mail
# provider and a stock apache/tika, and removes everything again.
#
#   ./test.sh                               build Rave and the AIO from this checkout
#   RAVE_TEST_IMAGE=img:tag ./test.sh       build the AIO on an existing Rave image
#   RAVE_AIO_TEST_IMAGE=img:tag ./test.sh   test an existing AIO image as it is
#   KEEP=1 ./test.sh                        leave the last container running
#
# Needs docker, curl and jq.
#
# Phase 1, a fresh start: healthy; the data folder laid out (rave, mail,
#   auth, ssl) with the right owners and modes; the setup code in the log and
#   the first administrator made with POST /api/setup (wrong code refused,
#   page closed afterwards); sign-in and IMAP from Rave; `rave-aio adduser`
#   and an administrator adding a user in the web (user directory helper);
#   mail fetched from the fake provider and delivered over LMTP with the
#   provider's read state; a password change in the web, then IMAPS on the
#   published port with the new password and not the old; only 3001 and 993
#   published; a mail with a PDF whose text is not searchable without Tika.
# Phase 2, restart and recreate: `docker restart` keeps users, mail and the
#   closed setup page, prints no new setup code; recreating the container
#   with TIKA_URL pointing at a stock apache/tika (as a changed form field
#   does) keeps everything, Rave reports Tika connected, and the attachment
#   backfill makes the old PDF's text searchable.
# Phase 3, supervision: Dovecot killed inside, the container ends and its
#   restart policy brings it back healthy; `docker stop` ends it with status 0
#   within the grace period.
# Phase 4, without the built-in Dovecot: IMAP_HOST set (the fake provider)
#   runs Rave alone (no Dovecot, no mail/auth folders, no first-run page) and
#   signs in there; RAVE_BUILTIN_IMAP=off without IMAP_HOST and =on with it
#   stop at start with a clear message.
set -euo pipefail

AIO_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$AIO_DIR/../.." && pwd)

for tool in docker curl jq; do
  command -v "$tool" >/dev/null || {
    echo "test.sh needs $tool" >&2
    exit 2
  }
done

P="raveaiotest$$"
TMP=$(mktemp -d)
NET="$P-net"
AIO="$P-aio"
PROVIDER_IMAGE=${PROVIDER_IMAGE:-dovecot/dovecot:2.4.5}
TIKA_IMAGE=${TIKA_IMAGE:-apache/tika:3.4.0.0}
BUILT=()
PASS=0
FAIL=0

free_port() {
  local p
  while :; do
    p=$((20000 + RANDOM % 20000))
    (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null || break
  done
  echo "$p"
}
PORT=$(free_port)
IMAPS_PORT=$(free_port)
API="http://127.0.0.1:$PORT/api"

cleanup() {
  local rc=$?
  if [[ -n ${KEEP:-} ]]; then
    echo "KEEP set: $AIO left running on http://127.0.0.1:$PORT (data: $TMP)."
    echo "Remove with: docker rm -f $AIO $P-provider $P-tika; docker network rm $NET"
    exit "$rc"
  fi
  echo "--- Cleaning up $P"
  docker rm -f "$AIO" "$P-provider" "$P-tika" "$P-once" >/dev/null 2>&1 || true
  # The data folders hold files of root and the mail user.
  if [[ -d $TMP ]]; then
    docker run --rm -v "$TMP:/t" --entrypoint /bin/sh "${IMAGE:-$PROVIDER_IMAGE}" -c 'rm -rf /t/*' >/dev/null 2>&1 || true
  fi
  docker network rm "$NET" >/dev/null 2>&1 || true
  if ((${#BUILT[@]})); then docker image rm -f "${BUILT[@]}" >/dev/null 2>&1 || true; fi
  rm -rf "$TMP"
  exit "$rc"
}
trap cleanup EXIT

ok() {
  PASS=$((PASS + 1))
  echo "  ok   $*"
}
bad() {
  FAIL=$((FAIL + 1))
  echo "  FAIL $*"
}
check() {
  local what=$1
  shift
  if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi
}
refused() { ! "$@"; }
wait_for() {
  local t=$1
  shift
  local end=$((SECONDS + t))
  until "$@"; do
    ((SECONDS < end)) || return 1
    sleep 2
  done
}

# --- The image ------------------------------------------------------------------
DOVECOT_PIN=$(sed -n 's/^ARG DOVECOT_IMAGE=//p' "$AIO_DIR/Dockerfile")
STACK_PIN=$(sed -n 's/.*image: \${DOVECOT_IMAGE:-\([^}]*\)}.*/\1/p' "$ROOT/deploy/stack/docker-compose.yml")
check "Dovecot in lockstep with the stack ($DOVECOT_PIN)" [ -n "$DOVECOT_PIN" ] && [ "$DOVECOT_PIN" = "$STACK_PIN" ]

if [[ -n ${RAVE_AIO_TEST_IMAGE:-} ]]; then
  IMAGE=$RAVE_AIO_TEST_IMAGE
else
  RAVE_BASE=${RAVE_TEST_IMAGE:-}
  if [[ -z $RAVE_BASE ]]; then
    echo "--- Building Rave from this checkout (cached layers make reruns quick)"
    RAVE_BASE="$P-rave:test"
    BUILT+=("$RAVE_BASE")
    docker build -q -t "$RAVE_BASE" "$ROOT" >/dev/null
  fi
  echo "--- Building the AIO image on $RAVE_BASE"
  IMAGE="$P-aio:test"
  BUILT+=("$IMAGE")
  docker build -q -f "$AIO_DIR/Dockerfile" --build-arg RAVE_IMAGE="$RAVE_BASE" --build-arg RAVE_VERSION=test \
    -t "$IMAGE" "$ROOT" >/dev/null
fi
check "the image declares no volume (one /data mapping only)" bash -c "[[ \$(docker image inspect -f '{{json .Config.Volumes}}' '$IMAGE') == null ]]"
check "the image has a healthcheck" bash -c "docker image inspect -f '{{json .Config.Healthcheck.Test}}' '$IMAGE' | grep -q 'rave-aio'"

docker network create "$NET" >/dev/null
# The user's "other account" (Gmail, ...): a second Dovecot on plain IMAP 31143.
docker run -d --name "$P-provider" --network "$NET" --network-alias provider -e USER_PASSWORD=provider-pass \
  -v "$ROOT/deploy/stack/test/provider.conf:/etc/dovecot/conf.d/zz-test.conf:ro" "$PROVIDER_IMAGE" >/dev/null

# run_aio <data dir> [docker run options...]: the container as Unraid starts
# it, fields left empty passed as VAR="".
run_aio() {
  local data=$1
  shift
  mkdir -p "$data"
  docker rm -f "$AIO" >/dev/null 2>&1 || true
  docker run -d --name "$AIO" --network "$NET" --restart unless-stopped \
    -p "127.0.0.1:$PORT:3001" -p "127.0.0.1:$IMAPS_PORT:993" -v "$data:/data" \
    -e TZ=Europe/Stockholm -e RAVE_ADMINS= -e TRUSTED_PROXIES= -e TIKA_URL= -e IMAP_HOST= \
    -e RAVE_BUILTIN_IMAP=auto -e RAVE_ADMIN_REQUIRE_2FA=false \
    -e FETCH_ALLOW_PLAIN_IMAP=true -e FETCH_ALLOW_PRIVATE_HOSTS=true -e FETCH_ALLOWED_PORTS=31143 \
    "$@" "$IMAGE" >/dev/null
}
health_status() { docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$AIO" 2>/dev/null; }
healthy() { [[ $(health_status) == healthy ]]; }
wait_healthy() { wait_for "${1:-180}" healthy; }
x() { docker exec -i "$AIO" "$@"; }
logs() { docker logs "$AIO" 2>&1; }

# --- Rave API helpers (as deploy/stack/test.sh) -----------------------------------
declare -A ACCOUNT=()
login_status() {
  local name=$1 user=$2 password=$3 body status
  body=$(jq -nc --arg e "$user" --arg p "$password" '{email: $e, password: $p}')
  for _ in 1 2 3 4; do
    status=$(curl -s -o "$TMP/login-$name.json" -w '%{http_code}' -c "$TMP/jar-$name" -H 'X-Requested-With: XMLHttpRequest' \
      -H 'Content-Type: application/json' -d "$body" "$API/auth/login")
    [[ $status == 429 ]] || break
    sleep 13
  done
  ACCOUNT[$name]=$(jq -r '.account.id // empty' "$TMP/login-$name.json" 2>/dev/null)
  echo "$status"
}
login() {
  # Not in $(...): login_status sets ACCOUNT in this shell.
  login_status "$@" >"$TMP/status-$1"
  [[ -n ${ACCOUNT[$1]:-} ]] || {
    echo "       (sign-in as $2: HTTP $(cat "$TMP/status-$1") $(head -c 300 "$TMP/login-$1.json" 2>/dev/null))" >&2
    return 1
  }
}
login_refused() { [[ $(login_status "$@") == 401 ]]; }
api() {
  local name=$1
  shift
  curl -s -b "$TMP/jar-$name" -H "X-Active-Account: ${ACCOUNT[$name]}" \
    -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"
}
folder_id() { api "$1" "$API/folders" | jq -r --arg n "$2" '.folders[] | select(.name == $n) | .id'; }
subjects() {
  local id
  id=$(folder_id "$1" "$2")
  [[ -n $id ]] || return 0
  api "$1" "$API/folders/$id/messages?refresh=true" | jq -r '.messages[]? | .subject'
}
has_subject() { grep -qxF "$3" < <(subjects "$1" "$2"); }
has_folders() { api "$1" "$API/folders" | jq -e '[.folders[].name] | (index("INBOX") != null and index("Sent") != null)' >/dev/null; }
admin_call() {
  local name=$1 method=$2 path=$3 body=${4:-'{}'}
  local -a data=()
  [[ $method == GET ]] || data=(-d "$body")
  curl -s -o "$TMP/admin.json" -w '%{http_code}' -b "$TMP/jar-$name" -H "X-Active-Account: ${ACCOUNT[$name]}" \
    -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -X "$method" "${data[@]}" "$API$path"
}
setup_needed() { curl -s "$API/setup" | jq -e '.needed == true' >/dev/null; }
setup_closed() { curl -s "$API/setup" | jq -e '.needed == false' >/dev/null; }
setup_post() {
  curl -s -o "$TMP/setup.json" -w '%{http_code}' -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg c "$1" --arg l "$2" --arg p "$3" '{code: $c, login: $l, password: $p}')" "$API/setup"
}
# The setup code from the log: the field of the JSON log entry.
setup_code() { logs | grep -o '"setup_code":"[^"]*"' | tail -1 | cut -d'"' -f4; }
tika_status() { api "$1" "$API/status" | jq -r '.search.tika'; }
dove_count() { x doveadm mailbox status -u "$1" messages "$2" 2>/dev/null | sed -n 's/.*messages=\([0-9]*\).*/\1/p'; }
mailbox_has() { [[ $(dove_count "$1" "$2") == "$3" ]]; }
provider_mail() {
  printf 'From: sender@example.org\r\nTo: %s\r\nSubject: %s\r\nMessage-ID: <%s@example.org>\r\nDate: %s\r\n\r\nTest message.\r\n' \
    "$1" "$2" "$3" "$(date -R)" | docker exec -i "$P-provider" doveadm save -u "$1" >/dev/null 2>&1
}
# IMAPS from the host on the published port, as another mail app would.
imaps_login() { curl -sk --max-time 20 -u "$1:$2" "imaps://127.0.0.1:$IMAPS_PORT/" >/dev/null; }
# Search hits: the attachment that matched, one per line.
found_in() {
  subjects "$1" INBOX >/dev/null
  api "$1" -X POST -d "$(jq -nc --arg q "$2" '{q: $q}')" "$API/search" | jq -r '.results[]? | .attachment_match.name // "-"'
}
finds() { [[ $(found_in "$1" "$2") == *"$3"* ]]; }
finds_nothing() { [[ -z $(found_in "$1" "$2") ]]; }
pdf_mail() {
  {
    printf 'From: shop@example.org\r\nTo: %s\r\nSubject: %s\r\nMessage-ID: <pdf-%s@example.org>\r\nDate: %s\r\n' "$1" "$2" "$$" "$(date -R)"
    printf 'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b0"\r\n\r\n'
    printf -- '--b0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSee the attachment.\r\n'
    printf -- '--b0\r\nContent-Type: application/pdf; name="text.pdf"\r\nContent-Disposition: attachment; filename="text.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n'
    base64 -w 76 "$ROOT/deploy/stack/test/ocr/text.pdf" | sed 's/$/\r/'
    printf -- '--b0--\r\n'
  } | x doveadm save -u "$1" -m INBOX
}

PW_ANNA="anna-test-password-1"
PW_BOB="bob-test-password-1"
PW_CAROL="carol-own-password-1"
DATA="$TMP/appdata"

# ================================================================================
echo "=== Phase 1: fresh start ($AIO, http://127.0.0.1:$PORT)"
run_aio "$DATA"
check "healthy" wait_healthy 180
check "the log names the versions and the built-in mail server" bash -c "docker logs '$AIO' 2>&1 | grep -q 'rave-aio: Rave [0-9a-z.]*, Dovecot $(cut -d: -f2 <<<"${DOVECOT_PIN%-root}"); built-in mail server on'"
check "data folder: rave, mail, auth, ssl" bash -c "[[ \$(cd '$DATA' && ls | tr '\n' ' ') == 'auth mail rave ssl ' ]]"
check "data folder: rave/ and auth/ root-only" bash -c "[[ \$(docker exec '$AIO' stat -c '%a %u' /data/rave /data/auth | tr '\n' ' ') == '700 0 700 0 ' ]]"
check "data folder: mail/ belongs to the mail user (1000)" bash -c "[[ \$(docker exec '$AIO' stat -c '%u %g' /data/mail) == '1000 1000' ]]"
check "data folder: the user list and doveadm key root-only" bash -c "[[ \$(docker exec '$AIO' stat -c '%a %u' /data/auth/passwd /data/auth/doveadm-api.key | tr '\n' ' ') == '600 0 600 0 ' ]]"
check "IMAPS certificate made for this install" bash -c "docker exec '$AIO' openssl x509 -in /data/ssl/tls.crt -noout -subject | grep -q 'CN *= *rave'"
# Rave's own environment (the process whose binary is /app/rav-email-server).
rave_env() { x sh -c 'for d in /proc/[0-9]*; do [ "$(readlink "$d/exe")" = /app/rav-email-server ] && tr "\0" "\n" <"$d/environ"; done' 2>/dev/null; }
check "Rave's environment: production, COOKIE_SECURE=auto, DATA_DIR=/data/rave" bash -c "$(declare -f rave_env x); AIO='$AIO'; e=\$(rave_env); grep -qx ENVIRONMENT=production <<<\"\$e\" && grep -qx COOKIE_SECURE=auto <<<\"\$e\" && grep -qx DATA_DIR=/data/rave <<<\"\$e\""
check "Rave's environment: empty fields unset (no TIKA_URL=), no RAVE_BUILTIN_IMAP" bash -c "$(declare -f rave_env x); AIO='$AIO'; e=\$(rave_env); [[ -n \$e ]] && ! grep -q '^TIKA_URL=' <<<\"\$e\" && ! grep -q '^RAVE_BUILTIN_IMAP=' <<<\"\$e\""

check "setup: the page is offered" setup_needed
CODE=$(setup_code)
check "setup: the code is in the log (plain lines too)" bash -c "[[ ${#CODE} -ge 16 ]] && docker logs '$AIO' 2>&1 | grep -A4 'Rave first-run setup' | grep -qF -- '$CODE'"
check "setup: a wrong code is refused" bash -c "[[ \$($(declare -f setup_post); $(declare -p TMP API); setup_post wrong-code-wrong-code anna@example.com '$PW_ANNA') =~ ^4 ]]"
check "setup: the first administrator is made" bash -c "[[ \$($(declare -f setup_post); $(declare -p TMP API); setup_post '$CODE' anna@example.com '$PW_ANNA') == 201 ]]"
check "setup: then closed" setup_closed
check "setup: a second try is refused (410)" bash -c "[[ \$($(declare -f setup_post); $(declare -p TMP API); setup_post '$CODE' eve@example.com eve-password-123) == 410 ]]"
check "setup: anna is in the user list" bash -c "docker exec '$AIO' rave-aio users | jq -e '[.users[].username] == [\"anna@example.com\"]' >/dev/null"
check "setup: recorded in /data/rave/first-admin.json" bash -c "docker exec '$AIO' cat /data/rave/first-admin.json | jq -e '.login == \"anna@example.com\"' >/dev/null"

check "anna signs in (plain http, COOKIE_SECURE=auto)" login anna anna@example.com "$PW_ANNA"
check "the sign-in cookies are not Secure over http" bash -c "[[ \$(awk -F'\t' 'NF >= 7' '$TMP/jar-anna' | wc -l) -gt 0 && -z \$(awk -F'\t' 'NF >= 7 && \$4 == \"TRUE\"' '$TMP/jar-anna') ]]"
check "IMAP from Rave to the built-in Dovecot (INBOX, Sent)" wait_for 30 has_folders anna
check "anna is an administrator" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api anna '$API/auth/accounts' | jq -e '.accounts[] | select(.email == \"anna@example.com\") | .isAdmin == true' >/dev/null"
check "her home is on the data folder" wait_for 20 docker exec "$AIO" test -d /data/mail/example.com/anna/Maildir

# rave-aio adduser (docker exec, password on stdin)
check "rave-aio adduser bob" bash -c "printf '%s\n' '$PW_BOB' | docker exec -i '$AIO' rave-aio adduser bob@example.com"
check "rave-aio adduser: a short password is refused" bash -c "! printf 'short\n' | docker exec -i '$AIO' rave-aio adduser dan@example.com 2>/dev/null"
# Rave lists the users again for an unknown login at most every 2 s (users/listing.rs).
sleep 3
check "bob signs in" login bob bob@example.com "$PW_BOB"
check "bob is no administrator" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call bob GET /admin/users) == 403 ]]"

# Administration → Users (the user directory helper through the web)
admin_call anna POST /admin/reauth "{\"password\":\"$PW_ANNA\"}" >/dev/null
admin_call anna POST /admin/users '{"login":"carol@example.com"}' >/dev/null
PW_CAROL_ONCE=$(jq -r '.password // empty' "$TMP/admin.json")
check "admin adds carol in the web (one-time password)" [ "${#PW_CAROL_ONCE}" -ge 20 ]
sleep 3
check "carol signs in with it and must change it" bash -c "$(declare -f login login_status); $(declare -p ACCOUNT TMP API); login carol carol@example.com '$PW_CAROL_ONCE' && jq -e '.account.mustChangePassword == true' '$TMP/login-carol.json' >/dev/null"
login carol carol@example.com "$PW_CAROL_ONCE" || true
api carol -X POST -d "$(jq -nc --arg c "$PW_CAROL_ONCE" --arg n "$PW_CAROL" '{current_password: $c, new_password: $n}')" "$API/auth/password" >"$TMP/carol-pw.json"
check "carol chooses her own password (helper writes the list)" jq -e '.status == "changed"' "$TMP/carol-pw.json"
check "admin lists anna, bob and carol" bash -c "$(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call anna GET /admin/users >/dev/null; jq -e '[.users[].login] | sort == [\"anna@example.com\", \"bob@example.com\", \"carol@example.com\"]' '$TMP/admin.json' >/dev/null"

# Fetching from the provider, delivered over LMTP
api anna -X POST -d '{"name":"Provider","host":"provider","port":31143,"security":"plain","username":"anna-ext@provider.test","password":"provider-pass"}' "$API/fetch-accounts" >"$TMP/acct.json"
check "connected account added" jq -e '.id' "$TMP/acct.json" >/dev/null
sleep 3
provider_mail anna-ext@provider.test "Hello anna" hello-anna
provider_mail anna-ext@provider.test "Already read" read-one
docker exec "$P-provider" doveadm flags add -u anna-ext@provider.test '\Seen' mailbox INBOX subject "Already read" >/dev/null 2>&1 || true
api anna -X POST "$API/fetch-accounts/$(jq -r .id "$TMP/acct.json")/fetch" >/dev/null || true
check "fetch + LMTP: delivered into anna's mailbox" wait_for 90 mailbox_has anna@example.com INBOX 2
check "fetch + LMTP: read at the provider arrives read (Sieve before-script)" bash -c "docker exec '$AIO' doveadm fetch -u anna@example.com flags mailbox INBOX subject 'Already read' | grep -q Seen"
check "Rave shows anna the mail" wait_for 30 has_subject anna INBOX "Hello anna"

# Password change in the web, then IMAPS from outside
PW_ANNA2="anna-web-password-2"
api anna -X POST -d "$(jq -nc --arg c "$PW_ANNA" --arg n "$PW_ANNA2" '{current_password: $c, new_password: $n}')" "$API/auth/password" >"$TMP/anna-pw.json"
check "web password change: changed and verified over IMAP" jq -e '.status == "changed" and .verified == true' "$TMP/anna-pw.json"
check "IMAPS on the published port: the new password" imaps_login anna@example.com "$PW_ANNA2"
check "IMAPS: the old password is refused" refused imaps_login anna@example.com "$PW_ANNA"
check "only 3001 and 993 are published" bash -c "[[ \$(docker port '$AIO' | cut -d' ' -f1 | sort -u | tr '\n' ' ') == '3001/tcp 993/tcp ' ]]"
PW_ANNA=$PW_ANNA2
login anna anna@example.com "$PW_ANNA" || true

# No Tika: attachment text is not searchable yet
api anna -X PUT -d '{"deep_index": true}' "$API/settings/display" >/dev/null
pdf_mail anna@example.com "Invoice with a PDF"
check "Rave lists the PDF mail" wait_for 60 has_subject anna INBOX "Invoice with a PDF"
check "without Tika: Rave reports no Tika" bash -c "[[ \$($(declare -f api tika_status); $(declare -p ACCOUNT TMP API); tika_status anna) != connected ]]"
sleep 20
check "without Tika: the PDF's text is not found" finds_nothing anna xylofon

# ================================================================================
echo "=== Phase 2: restart and recreate"
SINCE=$(date +%s)
docker restart "$AIO" >/dev/null
check "restart: healthy again" wait_healthy 180
check "restart: no new setup code in the log" bash -c "! docker logs --since '$SINCE' '$AIO' 2>&1 | grep -q 'first-run setup'"
check "restart: the setup page stays closed" setup_closed
check "restart: anna signs in" login anna anna@example.com "$PW_ANNA"
check "restart: her mail is there" wait_for 30 has_subject anna INBOX "Hello anna"
check "restart: carol's password kept" login carol carol@example.com "$PW_CAROL"

echo "--- Starting a stock $TIKA_IMAGE and recreating the container with TIKA_URL"
docker run -d --name "$P-tika" --network "$NET" --network-alias tika "$TIKA_IMAGE" >/dev/null
wait_for 120 docker exec "$P-provider" sh -c 'curl -sf http://tika:9998/version >/dev/null' || true
run_aio "$DATA" -e TIKA_URL=http://tika:9998
check "recreate: healthy" wait_healthy 180
check "recreate: no setup page, no code" bash -c "$(declare -f setup_closed); $(declare -p API); setup_closed && ! docker logs '$AIO' 2>&1 | grep -q 'first-run setup'"
check "recreate: anna signs in" login anna anna@example.com "$PW_ANNA"
check "recreate: Rave reports Tika connected" wait_for 60 bash -c "[[ \$($(declare -f api tika_status); $(declare -p ACCOUNT TMP API); tika_status anna) == connected ]]"
check "recreate: the old PDF is read by the backfill and found" wait_for 300 finds anna xylofon text.pdf
check "recreate: mail, users and admin kept" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api anna '$API/auth/accounts' | jq -e '.accounts[0].isAdmin == true' >/dev/null && [[ \$(docker exec '$AIO' rave-aio users | jq '.users | length') == 3 ]]"

# ================================================================================
echo "=== Phase 3: supervision"
RESTARTS=$(docker inspect -f '{{.RestartCount}}' "$AIO")
x sh -c 'kill -9 "$(cat /run/dovecot/master.pid)"' || true
restarted() { (($(docker inspect -f '{{.RestartCount}}' "$AIO") > RESTARTS)); }
check "Dovecot killed: the container ends and is restarted" wait_for 60 restarted
check "after the restart: healthy" wait_healthy 180
check "after the restart: the log says why" bash -c "docker logs '$AIO' 2>&1 | grep -q 'rave-aio: Dovecot exited'"
check "after the restart: anna signs in" login anna anna@example.com "$PW_ANNA"
START=$SECONDS
docker stop -t 20 "$AIO" >/dev/null
check "docker stop: ends with status 0" bash -c "[[ \$(docker inspect -f '{{.State.ExitCode}}' '$AIO') == 0 ]]"
check "docker stop: within 12 s" [ $((SECONDS - START)) -le 12 ]
check "docker stop: Rave and Dovecot were stopped in turn" bash -c "docker logs '$AIO' 2>&1 | grep -q 'rave-aio: stopping'"

# ================================================================================
echo "=== Phase 4: without the built-in Dovecot"
EXT="$TMP/external"
run_aio "$EXT" -e IMAP_HOST=provider -e IMAP_PORT=31143 -e TLS_ENABLED=false -e SMTP_HOST=smtp.invalid
check "IMAP_HOST set: healthy" wait_healthy 180
check "IMAP_HOST set: the log says built-in off" bash -c "docker logs '$AIO' 2>&1 | grep -q 'built-in mail server off (IMAP_HOST=provider)'"
check "IMAP_HOST set: no Dovecot running" refused x nc -z 127.0.0.1 143
check "IMAP_HOST set: only rave/ in the data folder" bash -c "[[ \$(ls '$EXT' | tr '\n' ' ') == 'rave ' ]]"
check "IMAP_HOST set: no first-run page" setup_closed
check "IMAP_HOST set: signs in at the external server" login ext anna-ext@provider.test provider-pass
check "IMAP_HOST set: its folders" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api ext '$API/folders' | jq -e '[.folders[].name] | index(\"INBOX\") != null' >/dev/null"

docker rm -f "$AIO" >/dev/null
once() {
  docker rm -f "$P-once" >/dev/null 2>&1 || true
  mkdir -p "$TMP/once"
  docker run --name "$P-once" -v "$TMP/once:/data" "$@" "$IMAGE" >"$TMP/once.log" 2>&1 && return 1
  return 0
}
check "RAVE_BUILTIN_IMAP=off without IMAP_HOST: stops at start" once -e RAVE_BUILTIN_IMAP=off -e IMAP_HOST=
check "  ... saying IMAP_HOST is needed" grep -q 'RAVE_BUILTIN_IMAP=off needs IMAP_HOST' "$TMP/once.log"
check "RAVE_BUILTIN_IMAP=on with IMAP_HOST: stops at start" once -e RAVE_BUILTIN_IMAP=on -e IMAP_HOST=imap.example.com
check "  ... naming the conflict" grep -q 'RAVE_BUILTIN_IMAP=on, but IMAP_HOST is set' "$TMP/once.log"
check "RAVE_BUILTIN_IMAP=maybe: stops at start" once -e RAVE_BUILTIN_IMAP=maybe

echo "=== $PASS passed, $FAIL failed"
((FAIL == 0))
