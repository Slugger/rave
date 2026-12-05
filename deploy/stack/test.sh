#!/usr/bin/env bash
# End-to-end test of the Rave stack. Brings the stack up under a throwaway
# project name (its own containers, volumes and networks; your .env is not
# used), checks it, and removes everything again.
#
#   ./test.sh                          build Rave from this checkout, test, clean up
#   RAVE_TEST_IMAGE=img:tag ./test.sh  test an existing image instead of building
#   KEEP=1 ./test.sh                   leave the stack running for a look afterwards
#
# Needs docker (with compose), curl and jq.
#
# Phase 1, a fresh multi-user install:
#   Rave health; two users from `rave-stack adduser`; login; IMAP from Rave to
#   Dovecot; a filter saved through ManageSieve; mail fetched from a fake
#   provider (a second Dovecot, playing Gmail) and delivered over LMTP with the
#   user's Sieve rule applied; each user sees only their own mail; Tika
#   reachable from Rave; sending without a Send through server is refused
#   clearly; `passwd`; a password change in the web (Rave's built-in user
#   directory helper) for Rave and IMAP, `disable`/`enable` through the helper
#   and `passwd` after it; `export`; administration in the web (`rave-stack
#   admin`, re-authentication, adding carol with a one-time password she must
#   change, disable across a restart, enable, the log, a non-admin refused,
#   `deluser` forgetting her in server.sqlite; with RAVE_ADMIN_REQUIRE_2FA
#   on, an administrator without two-step verification is refused); a
#   mixed-case login (LOGIN_CASE=lower) gets the same Rave data as the
#   lower-case one; `deluser` removes exactly one user.
# Phase 2, an existing Maildir from the host in the fs layout with UTF-8
#   folder names ("Köp") and a bare login: folders seen through Rave, and LMTP
#   delivery filed by Sieve into the UTF-8 folder on disk.
set -euo pipefail

STACK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd "$STACK_DIR"

for tool in docker curl jq; do
  command -v "$tool" >/dev/null || {
    echo "test.sh needs $tool" >&2
    exit 2
  }
done

PROJECT="ravestacktest$$"
TMP=$(mktemp -d)
ENV_FILE="$TMP/test.env"
BUILT_IMAGE=""
PASS=0
FAIL=0

# A free port on 127.0.0.1 for Rave.
while :; do
  PORT=$((20000 + RANDOM % 20000))
  (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null || break
done
API="http://127.0.0.1:$PORT/api"

if [[ -n ${RAVE_TEST_IMAGE:-} ]]; then
  IMAGE=$RAVE_TEST_IMAGE
  COMPOSE_FILES="docker-compose.yml:test/compose.test.yml"
else
  IMAGE="$PROJECT-rave:test"
  BUILT_IMAGE=$IMAGE
  COMPOSE_FILES="docker-compose.yml:compose.build.yml:test/compose.test.yml"
fi

write_env() {
  cat >"$ENV_FILE" <<EOF
COMPOSE_PROJECT_NAME=$PROJECT
COMPOSE_FILE=$COMPOSE_FILES
RAVE_IMAGE=$IMAGE
RAVE_DOMAIN=localhost
RAVE_PORT=$PORT
# Plain http in the test, so no Secure cookies.
RAVE_ENVIRONMENT=development
# The fake provider: plain IMAP on a private address and port 31143.
FETCH_ALLOW_PLAIN_IMAP=true
FETCH_ALLOW_PRIVATE_HOSTS=true
FETCH_ALLOWED_PORTS=31143
# The admin flow below runs without two-step verification; one check turns
# the requirement on (the default) and expects ADMIN_2FA_REQUIRED.
RAVE_ADMIN_REQUIRE_2FA=false
EOF
  if [[ $# -gt 0 ]]; then printf '%s\n' "$@" >>"$ENV_FILE"; fi
}

# docker compose and rave-stack both work on the test project only.
export COMPOSE_ENV_FILES="$ENV_FILE" RAVE_ENV_FILE="$ENV_FILE"
dc() { docker compose --progress quiet --project-directory "$STACK_DIR" "$@"; }

cleanup() {
  local rc=$?
  if [[ -n ${KEEP:-} ]]; then
    echo "KEEP set: stack $PROJECT left running on http://127.0.0.1:$PORT (env: $ENV_FILE)."
    echo "Remove with: COMPOSE_ENV_FILES=$ENV_FILE docker compose --project-directory $STACK_DIR down -v"
    exit "$rc"
  fi
  echo "--- Tearing down $PROJECT"
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  if [[ -n $BUILT_IMAGE ]]; then docker image rm -f "$BUILT_IMAGE" >/dev/null 2>&1 || true; fi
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
# check <description> <command...>
check() {
  local what=$1
  shift
  if "$@"; then ok "$what"; else bad "$what"; fi
}

# --- Rave API helpers -----------------------------------------------------------
# login <name> <login> <password>: a cookie jar and account id per name.
declare -A ACCOUNT=()
# Sign-ins are rate limited (a burst of 5, then one per 12 s): wait out a 429.
login_status() {
  local name=$1 user=$2 password=$3 body status try
  body=$(jq -nc --arg e "$user" --arg p "$password" '{email: $e, password: $p}')
  for try in 1 2 3 4; do
    status=$(curl -s -o "$TMP/login-$name.json" -w '%{http_code}' -c "$TMP/jar-$name" -H 'X-Requested-With: XMLHttpRequest' \
      -H 'Content-Type: application/json' -d "$body" "$API/auth/login")
    [[ $status == 429 ]] || break
    sleep 13
  done
  ACCOUNT[$name]=$(jq -r '.account.id // empty' "$TMP/login-$name.json" 2>/dev/null)
  echo "$status"
}
login() {
  login_status "$@" >/dev/null
  [[ -n ${ACCOUNT[$1]} ]]
}
# Refused for the credentials (401), not for the rate limit.
login_refused() { [[ $(login_status "$@") == 401 ]]; }
api() {
  local name=$1
  shift
  curl -s -b "$TMP/jar-$name" -H "X-Active-Account: ${ACCOUNT[$name]}" \
    -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"
}
folder_id() { api "$1" "$API/folders" | jq -r --arg n "$2" '.folders[] | select(.name == $n) | .id'; }
# Subjects in a folder, one per line (Rave syncs it from Dovecot on the way).
subjects() {
  local id
  id=$(folder_id "$1" "$2")
  [[ -n $id ]] || return 0
  api "$1" "$API/folders/$id/messages" | jq -r '.messages[]? | .subject'
}
flags_of() {
  local id
  id=$(folder_id "$1" "$2")
  api "$1" "$API/folders/$id/messages" | jq -r --arg s "$3" '.messages[]? | select(.subject == $s) | .flags'
}
# wait_for <seconds> <command...>
wait_for() {
  local t=$1
  shift
  local end=$((SECONDS + t))
  until "$@"; do
    ((SECONDS < end)) || return 1
    sleep 2
  done
}

# Save a message at the fake provider.
provider_mail() {
  local user=$1 subject=$2 id=$3
  printf 'From: sender@example.org\r\nTo: %s\r\nSubject: %s\r\nMessage-ID: <%s@example.org>\r\nDate: %s\r\n\r\nTest message.\r\n' \
    "$user" "$subject" "$id" "$(date -R)" | dc exec -T provider doveadm save -u "$user" >/dev/null 2>&1
}

dove() { dc exec -T dovecot "$@" </dev/null; }
mailbox_has() { [[ $(dove doveadm mailbox status -u "$1" messages "$2" 2>/dev/null) == *"messages=$3"* ]]; }
rave_dir() { dc run --rm --no-deps -T --entrypoint /app/rav-email-server rave user-dir "$1" </dev/null | tr -d '\r'; }
rave_dir_exists() { dc exec -T rave test -d "$1" </dev/null; }
# IMAP LOGIN straight at Dovecot (as a native mail app would).
# LOGOUT is sent once the LOGIN has its answer (up to 20 s): the ARGON2ID
# check can queue behind Rave's own reconnects after a change.
imap_login() {
  dc exec -T -e IMAP_USER="$1" -e IMAP_PASS="$2" dovecot sh -c '
    out=$(mktemp)
    { printf "a LOGIN \"%s\" \"%s\"\r\n" "$IMAP_USER" "$IMAP_PASS"
      i=0
      while [ $i -lt 40 ] && ! grep -q "^a " "$out"; do sleep 0.5; i=$((i + 1)); done
      printf "b LOGOUT\r\n"; } | nc -q 2 127.0.0.1 143 >"$out"
    cat "$out"; rm -f "$out"' </dev/null | grep -q '^a OK'
}
refused() { ! "$@"; }
# The built-in user directory helper in the rave container, request on stdin.
user_directory() { dc exec -T rave /app/rav-email-server user-directory passwd-file /etc/dovecot/auth/passwd; }

PW_ANNA="anna-test-password-1"
PW_BOB="bob-test-password-1"

# ================================================================================
echo "=== Phase 1: fresh multi-user stack ($PROJECT, http://127.0.0.1:$PORT)"
write_env
if [[ -n $BUILT_IMAGE ]]; then
  echo "--- Building Rave from this checkout (cached layers make reruns quick)"
  dc build rave
fi
echo "--- Starting"
dc up -d --wait --wait-timeout 300

check "Rave health" bash -c "curl -sf '$API/health' | jq -e '.status == \"ok\" and (.capabilities | index(\"fetch_accounts\"))' >/dev/null"

echo "$PW_ANNA" | ./rave-stack adduser anna@example.test --password-stdin >/dev/null
echo "$PW_BOB" | ./rave-stack adduser bob@example.test --password-stdin >/dev/null
check "adduser: two users in the passwd-file" bash -c "[[ \$(docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot awk -F: '{print \$1}' /etc/dovecot/auth/passwd | tr -d '\r' | sort | tr '\n' ' ') == 'anna@example.test bob@example.test ' ]]"
check "adduser: per-user homes" dove test -d /srv/vmail/example.test/anna/Maildir -a -d /srv/vmail/example.test/bob/Maildir
check "adduser: an existing login is refused" bash -c "! echo '$PW_ANNA' | ./rave-stack adduser anna@example.test --password-stdin 2>/dev/null"
check "adduser: an upper-case login is refused" bash -c "! echo '$PW_ANNA' | ./rave-stack adduser Carl@example.test --password-stdin 2>/dev/null"
check "password hashes are ARGON2ID" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot grep -c '{ARGON2ID}' /etc/dovecot/auth/passwd | grep -q '^2'"

check "login as anna" login anna anna@example.test "$PW_ANNA"
check "login as bob" login bob bob@example.test "$PW_BOB"
check "login with a wrong password is refused" bash -c "! curl -s -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -d '{\"email\":\"anna@example.test\",\"password\":\"wrong-password\"}' '$API/auth/login' | jq -e '.account.id' >/dev/null"
check "IMAP from Rave to Dovecot (anna's folders: INBOX, Sent, Junk)" bash -c "[[ \$(curl -s -b '$TMP/jar-anna' -H 'X-Active-Account: ${ACCOUNT[anna]}' '$API/folders' | jq -r '[.folders[].name] | (index(\"INBOX\") != null and index(\"Sent\") != null and index(\"Junk\") != null)') == true ]]"

# A filter saved through ManageSieve into anna's active Sieve script.
api anna -X POST -d '{"name":"Bills","conditions":[{"field":"subject","op":"contains","value":"invoice"}],"actions":[{"action_type":"move","action_value":"Bills"},{"action_type":"mark_starred","action_value":null}]}' "$API/filters" >/dev/null
check "ManageSieve: Rave reads the rule back" bash -c "[[ \$(curl -s -b '$TMP/jar-anna' -H 'X-Active-Account: ${ACCOUNT[anna]}' '$API/filters' | jq -r '[.rules[].name] | index(\"Bills\") != null') == true ]]"
check "ManageSieve: the script is active in anna's home" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot doveadm sieve list -u anna@example.test | grep -q ACTIVE"

# Connected accounts at the fake provider, fetched into each mailbox.
for u in anna bob; do
  api "$u" -X POST -d "$(jq -nc --arg u "$u-ext@provider.test" '{name: "Provider", host: "provider", port: 31143, security: "plain", username: $u, password: "provider-pass"}')" "$API/fetch-accounts" >"$TMP/acct-$u.json"
done
check "connected account added (anna)" jq -e '.id' "$TMP/acct-anna.json" >/dev/null
check "connected account added (bob)" jq -e '.id' "$TMP/acct-bob.json" >/dev/null
sleep 3
provider_mail anna-ext@provider.test "Your invoice 42" inv42
provider_mail anna-ext@provider.test "Hello anna" hello-anna
provider_mail bob-ext@provider.test "Hello bob" hello-bob
for u in anna bob; do
  api "$u" -X POST "$API/fetch-accounts/$(jq -r .id "$TMP/acct-$u.json")/fetch" >/dev/null || true
done
check "fetch + LMTP: anna's mail delivered" wait_for 90 mailbox_has anna@example.test INBOX 1
check "fetch + LMTP + Sieve: the invoice filed into Bills" wait_for 60 mailbox_has anna@example.test Bills 1
check "fetch + LMTP: bob's mail delivered" wait_for 60 mailbox_has bob@example.test INBOX 1
check "Sieve imap4flags: the invoice is flagged" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot doveadm fetch -u anna@example.test flags mailbox Bills | grep -q Flagged"
check "Rave shows anna her mail" wait_for 30 bash -c "$(declare -f api folder_id subjects); $(declare -p ACCOUNT TMP API); subjects anna INBOX | grep -qx 'Hello anna'"
check "Rave shows anna the filed invoice, starred" wait_for 30 bash -c "$(declare -f api folder_id flags_of); $(declare -p ACCOUNT TMP API); [[ \$(flags_of anna Bills 'Your invoice 42') == *Flagged* ]]"
check "anna does not see bob's mail" bash -c "$(declare -f api folder_id subjects); $(declare -p ACCOUNT TMP API); ! subjects anna INBOX | grep -q 'Hello bob'"
check "Rave shows bob his mail, and only his" bash -c "$(declare -f api folder_id subjects); $(declare -p ACCOUNT TMP API); [[ \$(subjects bob INBOX) == 'Hello bob' ]] && [[ -z \$(subjects bob Bills) ]]"

check "Tika reachable from Rave" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T rave curl -sf http://tika:9998/version | grep -q 'Apache Tika'"
check "Rave reports Tika connected" bash -c "[[ \$(curl -s -b '$TMP/jar-anna' -H 'X-Active-Account: ${ACCOUNT[anna]}' '$API/status' | jq -r .search.tika) == connected ]]"
check "sending without a Send through server is refused with a reason" bash -c "curl -s -b '$TMP/jar-anna' -H 'X-Active-Account: ${ACCOUNT[anna]}' -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -d '{\"to\":[\"x@example.org\"],\"subject\":\"t\",\"text_body\":\"t\"}' '$API/outbox' | jq -e '.error.status == 503 and (.error.message | test(\"Send through\"))' >/dev/null"

# passwd
echo "anna-new-password-2" | ./rave-stack passwd anna@example.test --password-stdin >/dev/null
check "passwd: the new password works" login anna2 anna@example.test anna-new-password-2
check "passwd: the old password no longer works" bash -c "! curl -s -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -d '{\"email\":\"anna@example.test\",\"password\":\"$PW_ANNA\"}' '$API/auth/login' | jq -e '.account.id' >/dev/null"

# Password change in the web (Settings → Security → Password)
PW_WEB="anna-web-password-3"
api anna2 -X POST -d "$(jq -nc --arg c anna-new-password-2 --arg n "$PW_WEB" '{current_password: $c, new_password: $n}')" \
  "$API/auth/password" >"$TMP/password.json"
check "web password change: done and verified over IMAP" jq -e '.status == "changed" and .verified == true' "$TMP/password.json"
check "web password change: the new password signs in to Rave" login anna4 anna@example.test "$PW_WEB"
check "web password change: the old password no longer signs in to Rave" login_refused anna5 anna@example.test anna-new-password-2
check "web password change: the new password works for IMAP" imap_login anna@example.test "$PW_WEB"
check "web password change: the old password fails for IMAP at once" refused imap_login anna@example.test anna-new-password-2
check "web password change: the user list is still root-only" bash -c "[[ \$(docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot stat -c '%a %u' /etc/dovecot/auth/passwd | tr -d '\r') == '600 0' ]]"
check "web password change: bob's line is untouched" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot grep -c '^bob@example.test:{ARGON2ID}[^:]*::::::\$' /etc/dovecot/auth/passwd | grep -qx 1"

# disable / enable through the helper
echo '{"op":"disable","username":"anna@example.test"}' | user_directory
check "disable: IMAP sign-in refused" refused imap_login anna@example.test "$PW_WEB"
check "disable: Rave sign-in refused" login_refused anna6 anna@example.test "$PW_WEB"
check "disable: list shows anna disabled, bob not" bash -c "echo '{\"op\":\"list\"}' | docker compose --progress quiet --project-directory '$STACK_DIR' exec -T rave /app/rav-email-server user-directory passwd-file /etc/dovecot/auth/passwd | jq -e '[.users[] | select(.disabled) | .username] == [\"anna@example.test\"]' >/dev/null"
printf 'LHLO test\r\nMAIL FROM:<sender@example.org>\r\nRCPT TO:<anna@example.test>\r\nDATA\r\nFrom: sender@example.org\r\nSubject: While disabled\r\nMessage-ID: <disabled1@example.org>\r\n\r\nx\r\n.\r\nQUIT\r\n' |
  dc exec -T dovecot nc -q 5 127.0.0.1 24 >"$TMP/lmtp-disabled.log" 2>&1 || true
check "disable: mail is still delivered" grep -q '^250 2.0.0 <anna@example.test>' "$TMP/lmtp-disabled.log"
echo '{"op":"enable","username":"anna@example.test"}' | user_directory
check "enable: IMAP sign-in works again" imap_login anna@example.test "$PW_WEB"
check "enable: Rave sign-in works again" login anna7 anna@example.test "$PW_WEB"
check "the helper refuses an unknown user (exit 2)" bash -c "echo '{\"op\":\"disable\",\"username\":\"nobody@example.test\"}' | docker compose --progress quiet --project-directory '$STACK_DIR' exec -T rave /app/rav-email-server user-directory passwd-file /etc/dovecot/auth/passwd 2>/dev/null; [[ \$? == 2 ]]"

# rave-stack passwd still works on the list the helper wrote (and sets the
# password the rest of the test uses).
echo "anna-new-password-2" | ./rave-stack passwd anna@example.test --password-stdin >/dev/null
check "passwd after the helper: the new password works" login anna8 anna@example.test anna-new-password-2
check "passwd after the helper: the web password no longer works for IMAP" refused imap_login anna@example.test "$PW_WEB"

# LOGIN_CASE=lower: "Anna@" is the same person as "anna@" (Dovecot lower-cases
# logins too): no second data directory, and Rave's own settings (here the
# connected account, kept in Rave's database) are hers.
rave_dirs() { dc exec -T rave sh -c 'ls /data | grep -cE "^[0-9a-f]{64}$"' </dev/null | tr -d '\r'; }
DIRS_BEFORE=$(rave_dirs)
check "mixed case: Anna@example.test signs in" login annamixed Anna@example.test anna-new-password-2
check "mixed case: no second data directory" [ "$(rave_dirs)" = "$DIRS_BEFORE" ]
check "mixed case: user-dir gives the same directory" [ "$(rave_dir Anna@example.test)" = "$(rave_dir anna@example.test)" ]
check "mixed case: sees anna's connected account (Rave's database)" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api annamixed '$API/fetch-accounts' | jq -e '[.accounts[].username] == [\"anna-ext@provider.test\"]' >/dev/null"

# user-dir and export
ANNA_DIR=$(rave_dir anna@example.test)
BOB_DIR=$(rave_dir bob@example.test)
check "user-dir is DATA_DIR/sha256(login)" [ "$ANNA_DIR" = "/data/$(printf '%s' anna@example.test | sha256sum | cut -d' ' -f1)" ]
check "Rave data dirs exist for both" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T rave test -d '$ANNA_DIR' -a -d '$BOB_DIR'"
./rave-stack export anna@example.test "$TMP/anna.tar.gz" >/dev/null
check "export: mail and Rave data in the tarball" bash -c "tar -xzOf '$TMP/anna.tar.gz' mail.tar | tar -t | grep -q 'Maildir/' && tar -xzOf '$TMP/anna.tar.gz' rave-data.tar | tar -t | grep -q 'db.sqlite'"
check "list shows both users" bash -c "[[ \$(./rave-stack list | grep -c '@example.test') == 2 ]]"

# admin_call <name> <method> <path> [body]: the HTTP status, the body in $TMP/admin.json.
admin_call() {
  local name=$1 method=$2 path=$3 body=${4:-'{}'}
  local -a data=()
  [[ $method == GET ]] || data=(-d "$body")
  curl -s -o "$TMP/admin.json" -w '%{http_code}' -b "$TMP/jar-$name" -H "X-Active-Account: ${ACCOUNT[$name]}" \
    -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -X "$method" "${data[@]}" "$API$path"
}
admin_code() { jq -r '.error.code // empty' "$TMP/admin.json"; }

# Administration: anna becomes an administrator and manages carol in the web.
PW_ANNA_NOW="anna-new-password-2"
PW_CAROL="carol-own-password-1"
./rave-stack admin anna@example.test on >/dev/null
check "admin on: RAVE_ADMINS in the settings file" grep -qx 'RAVE_ADMINS=anna@example.test' "$ENV_FILE"
# RAVE_ADMIN_REQUIRE_2FA=true (the default): anna has no two-step
# verification, so every admin route refuses her, re-authentication included.
sed -i 's/^RAVE_ADMIN_REQUIRE_2FA=.*/RAVE_ADMIN_REQUIRE_2FA=true/' "$ENV_FILE"
dc up -d --wait --wait-timeout 120 rave
check "admin 2FA required: anna signs in" login admin2fa anna@example.test "$PW_ANNA_NOW"
check "admin 2FA required: the users are refused with ADMIN_2FA_REQUIRED" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin2fa GET /admin/users) == 403 ]] && jq -e '.error.code == \"ADMIN_2FA_REQUIRED\"' '$TMP/admin.json' >/dev/null"
check "admin 2FA required: so is re-authentication" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin2fa POST /admin/reauth '{\"password\":\"$PW_ANNA_NOW\"}') == 403 ]] && jq -e '.error.code == \"ADMIN_2FA_REQUIRED\"' '$TMP/admin.json' >/dev/null"
sed -i 's/^RAVE_ADMIN_REQUIRE_2FA=.*/RAVE_ADMIN_REQUIRE_2FA=false/' "$ENV_FILE"
dc up -d --wait --wait-timeout 120 rave
check "admin: the server offers administration" bash -c "curl -sf '$API/health' | jq -e '.capabilities | index(\"admin\")' >/dev/null"
check "admin: anna signs in as an administrator" login admin anna@example.test "$PW_ANNA_NOW"
check "admin: the account list says so" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api admin '$API/auth/accounts' | jq -e '.accounts[] | select(.email == \"anna@example.test\") | .isAdmin == true' >/dev/null"
check "admin: the users need a recent re-authentication" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin GET /admin/users) == 401 ]] && jq -e '.error.code == \"REAUTH_REQUIRED\"' '$TMP/admin.json' >/dev/null"
check "admin: a wrong password does not re-authenticate" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/reauth '{\"password\":\"wrong-password\"}') == 403 ]]"
check "admin: re-authentication with the password (checked over IMAP)" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/reauth '{\"password\":\"$PW_ANNA_NOW\"}') == 200 ]]"
check "admin: bob (no administrator) is refused" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call bob GET /admin/users) == 403 ]] && jq -e '.error.code == \"NOT_ADMIN\"' '$TMP/admin.json' >/dev/null"

admin_call admin POST /admin/users '{"login":"carol@example.test"}' >/dev/null
cp "$TMP/admin.json" "$TMP/carol-added.json"
PW_CAROL_ONCE=$(jq -r '.password // empty' "$TMP/carol-added.json")
check "admin adds carol with a one-time password" bash -c "[[ ${#PW_CAROL_ONCE} -ge 20 ]] && jq -e '.login == \"carol@example.test\"' '$TMP/carol-added.json' >/dev/null"
check "admin: an existing login is refused" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/users '{\"login\":\"carol@example.test\"}') == 409 ]]"
check "admin: anna cannot disable herself" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/users/anna@example.test/disable) == 403 ]]"
check "carol signs in with the one-time password" login carol carol@example.test "$PW_CAROL_ONCE"
check "carol must change it first" jq -e '.account.mustChangePassword == true' "$TMP/login-carol.json"
check "carol: PASSWORD_CHANGE_REQUIRED for her folders" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api carol '$API/folders' | jq -e '.error.code == \"PASSWORD_CHANGE_REQUIRED\"' >/dev/null"
api carol -X POST -d "$(jq -nc --arg c "$PW_CAROL_ONCE" --arg n "$PW_CAROL" '{current_password: $c, new_password: $n}')" "$API/auth/password" >"$TMP/carol-password.json"
check "carol chooses her own password" jq -e '.status == "changed"' "$TMP/carol-password.json"
check "carol: her folders after the change" bash -c "$(declare -f api); $(declare -p ACCOUNT TMP API); api carol '$API/folders' | jq -e '.folders | map(.name) | index(\"INBOX\") != null' >/dev/null"

check "admin disables carol" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/users/carol@example.test/disable) == 200 ]]"
check "disabled: carol's session is gone" bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' -b '$TMP/jar-carol' -H 'X-Active-Account: ${ACCOUNT[carol]}' '$API/auth/session') == 401 ]]"
check "disabled: IMAP refuses carol" refused imap_login carol@example.test "$PW_CAROL"
check "disabled: Rave refuses carol" login_refused carol2 carol@example.test "$PW_CAROL"
dc restart rave
wait_for 120 curl -sf "$API/health" >/dev/null
# The mail server lets her in again (the helper only); Rave's own record still says no.
echo '{"op":"enable","username":"carol@example.test"}' | user_directory
check "after a restart: Rave still refuses carol (server database)" bash -c "[[ \$($(declare -f login_status); $(declare -p ACCOUNT TMP API); login_status carol3 carol@example.test '$PW_CAROL') == 403 ]] && jq -e '.error.code == \"ACCOUNT_DISABLED\"' '$TMP/login-carol3.json' >/dev/null"
echo '{"op":"disable","username":"carol@example.test"}' | user_directory
check "after a restart: re-authentication is asked again" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin GET /admin/users) == 401 ]]"
admin_call admin POST /admin/reauth "{\"password\":\"$PW_ANNA_NOW\"}" >/dev/null
check "after a restart: the list shows carol disabled" bash -c "$(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin GET /admin/users >/dev/null; jq -e '.users[] | select(.login == \"carol@example.test\") | .disabled and .disabledAt != null and .createdBy == \"anna@example.test\"' '$TMP/admin.json' >/dev/null"
check "admin enables carol" bash -c "[[ \$($(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin POST /admin/users/carol@example.test/enable) == 200 ]]"
check "enabled: carol signs in" login carol4 carol@example.test "$PW_CAROL"
check "the administrators' log lists the actions" bash -c "$(declare -f admin_call); $(declare -p ACCOUNT TMP API); admin_call admin GET '/admin/log?limit=10' >/dev/null; jq -e '[.entries[].action] == [\"enable_user\", \"disable_user\", \"add_user\"] and all(.entries[]; .admin == \"anna@example.test\")' '$TMP/admin.json' >/dev/null"
check "the log holds no password" bash -c "! grep -qF '$PW_CAROL_ONCE' '$TMP/admin.json' && ! docker compose --progress quiet --project-directory '$STACK_DIR' logs rave 2>&1 | grep -qF '$PW_CAROL_ONCE'"
./rave-stack deluser carol@example.test --yes >/dev/null
dc up -d --wait --wait-timeout 120 rave
check "deluser: carol's row is gone from the server database" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' run --rm --no-deps -T --entrypoint /app/rav-email-server rave server-db forget carol@example.test </dev/null | grep -q 'forgot 0 row'"
./rave-stack admin anna@example.test off >/dev/null
check "admin off: RAVE_ADMINS emptied" grep -qx 'RAVE_ADMINS=' "$ENV_FILE"

# deluser removes bob and nothing of anna's
./rave-stack deluser bob@example.test --yes >/dev/null
check "deluser: bob is gone from the passwd-file" bash -c "! docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot grep -q '^bob@' /etc/dovecot/auth/passwd"
check "deluser: bob's home is gone" bash -c "! docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot test -e /srv/vmail/example.test/bob"
dc up -d --wait --wait-timeout 120 rave
check "deluser: bob's Rave data is gone" bash -c "! docker compose --progress quiet --project-directory '$STACK_DIR' exec -T rave test -e '$BOB_DIR'"
check "deluser: anna is still in the passwd-file" bash -c "docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot grep -q '^anna@example.test:' /etc/dovecot/auth/passwd"
check "deluser: anna's mail is untouched" mailbox_has anna@example.test Bills 1
check "deluser: anna's Rave data is untouched" rave_dir_exists "$ANNA_DIR"
check "deluser: anna still signs in and sees her mail" bash -c "$(declare -f login login_status api folder_id subjects); $(declare -p ACCOUNT TMP API); login anna3 anna@example.test anna-new-password-2 && subjects anna3 INBOX | grep -qx 'Hello anna'"
check "deluser: bob cannot sign in" bash -c "! curl -s -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -d '{\"email\":\"bob@example.test\",\"password\":\"$PW_BOB\"}' '$API/auth/login' | jq -e '.account.id' >/dev/null"
check "deluser: an unknown user is refused" bash -c "! ./rave-stack deluser carl@example.test --yes 2>/dev/null"

# ================================================================================
echo "=== Phase 2: an existing Maildir (fs layout, UTF-8 folder names, bare login)"
dc down -v --remove-orphans >/dev/null
MAILDIR="$TMP/existing"
for d in Inbox Köp Archive/2024; do mkdir -p "$MAILDIR/mail/$d/cur" "$MAILDIR/mail/$d/new" "$MAILDIR/mail/$d/tmp"; done
printf 'From: a@example.org\r\nSubject: Old inbox mail\r\nMessage-ID: <old1@example.org>\r\n\r\nx\r\n' >"$MAILDIR/mail/Inbox/cur/1700000000.1.host:2,S"
printf 'From: shop@example.org\r\nSubject: Kvitto 1\r\nMessage-ID: <old2@example.org>\r\n\r\nx\r\n' >"$MAILDIR/mail/Köp/cur/1700000000.2.host:2,S"
# The Maildir belongs to whoever runs the test, except root: the stack refuses
# MAIL_UID 0, so as root the tree is handed to an ordinary uid first.
OWNER_UID=$(id -u) OWNER_GID=$(id -g)
if ((OWNER_UID == 0)); then
  OWNER_UID=5000 OWNER_GID=5000
  chown -R "$OWNER_UID:$OWNER_GID" "$MAILDIR"
fi
write_env "MAIL_DATA=$MAILDIR" "MAIL_UID=$OWNER_UID" "MAIL_GID=$OWNER_GID" \
  "MAIL_HOME=/srv/vmail" "MAIL_PATH=%{home}/mail" "MAIL_LAYOUT=fs" "MAIL_UTF8=yes" \
  "MAIL_INBOX_DIR=Inbox" "MAIL_FOLDERS_AUTO=no"
dc up -d --wait --wait-timeout 300
echo "owner-test-password-1" | ./rave-stack adduser owner --password-stdin >/dev/null
check "fs layout: Dovecot sees Inbox, Köp and Archive/2024" bash -c "[[ \$(docker compose --progress quiet --project-directory '$STACK_DIR' exec -T dovecot doveadm mailbox list -u owner | tr -d '\r' | sort | tr '\n' ' ') == 'Archive Archive/2024 INBOX Köp ' ]]"
check "fs layout: login with a bare name" login owner owner owner-test-password-1
# IMAP names are modified UTF-7 on the wire ("Köp" is "K&APY-p"); Rave's web
# app shows them decoded, and its filter editor sends them encoded.
check "fs layout: Rave shows the UTF-8 folder and its mail" wait_for 30 bash -c "$(declare -f api folder_id subjects); $(declare -p ACCOUNT TMP API); subjects owner 'K&APY-p' | grep -qx 'Kvitto 1'"
check "fs layout: Rave shows the old INBOX mail" wait_for 30 bash -c "$(declare -f api folder_id subjects); $(declare -p ACCOUNT TMP API); subjects owner INBOX | grep -qx 'Old inbox mail'"
api owner -X POST -d '{"name":"Kvitton","conditions":[{"field":"subject","op":"contains","value":"kvitto"}],"actions":[{"action_type":"move","action_value":"K&APY-p"}]}' "$API/filters" >/dev/null
printf 'LHLO test\r\nMAIL FROM:<shop@example.org>\r\nRCPT TO:<owner>\r\nDATA\r\nFrom: shop@example.org\r\nSubject: Kvitto 2\r\nMessage-ID: <new2@example.org>\r\n\r\nx\r\n.\r\nQUIT\r\n' |
  dc exec -T dovecot nc -q 5 127.0.0.1 24 >"$TMP/lmtp.log" 2>&1 || true
check "fs layout: LMTP delivery accepted" grep -q '^250 2.0.0 <owner>' "$TMP/lmtp.log"
check "fs layout: Sieve filed it into the UTF-8 folder on disk" bash -c "ls '$MAILDIR/mail/Köp/new' '$MAILDIR/mail/Köp/cur' | grep -c '^[0-9]' | grep -qx 2"
check "fs layout: no UTF-7 or Maildir++ duplicates were made" bash -c "[[ -z \$(find '$MAILDIR/mail' -maxdepth 1 \\( -name '.*' -o -name '*&*' \\) -print) ]]"
check "fs layout: new files belong to MAIL_UID" bash -c "[[ -z \$(find '$MAILDIR' ! -uid $OWNER_UID -print) ]]"
check "fs layout: deluser keeps a shared home" bash -c "./rave-stack deluser owner --yes >/dev/null && [[ -d '$MAILDIR/mail/Köp/cur' ]]"

echo "=== $PASS passed, $FAIL failed"
((FAIL == 0))
