#!/usr/bin/env bash
# Offline tests for `./rave-stack update`: fake releases in a directory
# (RAVE_STACK_API, RAVE_STACK_RAW as file:// URLs), a stand-in for docker,
# and stacks made from this checkout's files: a downloaded one and a git
# checkout. No network, no containers.
#
#   deploy/stack/test-update.sh
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

PASS=0 FAIL=0
check() {
  local name=$1
  shift
  if "$@"; then
    PASS=$((PASS + 1))
    echo "ok   $name"
  else
    FAIL=$((FAIL + 1))
    echo "FAIL $name"
  fi
}

FILES=(docker-compose.yml compose.build.yml compose.imaps.yml compose.ocr.yml compose.office.yml
  .env.example Caddyfile README.md rave-stack dovecot/dovecot.conf dovecot/start.sh
  tika/Dockerfile tika/install-ocr-langs.sh tika/tika-config.xml tika/tika-config-ocr.xml)

# --- docker stand-in -------------------------------------------------------------
mkdir -p "$TMP/bin"
cat >"$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $* | COMPOSE_FILE=${COMPOSE_FILE-unset}" >>"$FAKE_LOG"
case " $* " in
  *" ps --services --status running "*) printf 'rave\ndovecot\ntika\n' ;;
  *" ps --format "*) echo "SERVICE IMAGE STATUS" ;;
esac
exit 0
EOF
chmod +x "$TMP/bin/docker"
export PATH="$TMP/bin:$PATH" FAKE_LOG=$TMP/docker.log
# Must not win over .env's COMPOSE_FILE.
export COMPOSE_FILE=from-the-shell.yml

# --- Fake releases: v0.8.0 = this checkout's files, v0.9.0 changes some ----------
API=$TMP/api RAW=$TMP/raw
mkdir -p "$API/releases"
echo '{"url": "x", "tag_name": "v0.9.0", "name": "Rave 0.9.0"}' >"$API/releases/latest"
echo '[{"name": "v0.9.0"}, {"name": "v0.8.0"}]' >"$API/tags"
release() { # release <tag>: deploy/stack of that fake release
  echo "$RAW/$1/deploy/stack"
}
R8=$(release v0.8.0) R9=$(release v0.9.0)
for f in "${FILES[@]}"; do
  mkdir -p "$(dirname "$R8/$f")" "$(dirname "$R9/$f")"
  cp "$HERE/$f" "$R8/$f"
  cp "$HERE/$f" "$R9/$f"
done
echo "# changed in 0.9.0" >>"$R9/dovecot/dovecot.conf"
echo "# changed in 0.9.0" >>"$R9/docker-compose.yml"
echo "# changed in 0.9.0" >>"$R9/tika/tika-config-ocr.xml"
printf '%s\n' '# New in 0.9.0' 'NEW_SETTING=1' '#OTHER_NEW=2' 'RAVE_DOMAIN_ALIAS=' >>"$R9/.env.example"
export RAVE_STACK_API=file://$API RAVE_STACK_RAW=file://$RAW

tree_sum() { # every file below a directory, with its content
  (cd "$1" && find . -type f ! -path './.git/*' -print0 | sort -z | xargs -0 sha256sum)
}

# --- A downloaded stack at 0.8.0, with the administrator's changes -----------------
S=$TMP/stack
mkdir -p "$S"
cp -R "$R8/." "$S/"
echo "# my own change" >>"$S/docker-compose.yml"
rm "$S/tika/tika-config-ocr.xml"
printf 'RAVE_DOMAIN=mail.example.test\nCOMPOSE_FILE=docker-compose.yml:compose.ocr.yml\nRAVE_DOMAIN_ALIAS=x\n' >"$S/.env"
env_sum=$(sha256sum <"$S/.env")

# Dry run: says what it would do, changes nothing.
before=$(tree_sum "$S")
: >"$FAKE_LOG"
check "dry run: runs" bash -c "bash '$S/rave-stack' update --dry-run >'$TMP/out' 2>&1"
check "dry run: nothing changed in the stack" test "$before" = "$(tree_sum "$S")"
check "dry run: no docker" test ! -s "$FAKE_LOG"
check "dry run: the latest release" grep -q 'to v0.9.0 (dry run' "$TMP/out"
check "dry run: changed file would be updated" grep -q 'dovecot/dovecot.conf: would be updated' "$TMP/out"
check "dry run: .env.example would be updated" grep -q '\.env\.example: would be updated' "$TMP/out"
check "dry run: missing file would be added" grep -q 'tika/tika-config-ocr.xml: new in v0.9.0, would be added' "$TMP/out"
check "dry run: edited file would be kept" grep -q 'docker-compose.yml: changed here, so kept; v0.9.0.s version would be written to docker-compose.yml.new' "$TMP/out"
check "dry run: diff hint" grep -q 'diff -u docker-compose.yml docker-compose.yml.new' "$TMP/out"
check "dry run: unchanged files are not listed" bash -c "! grep -q 'Caddyfile' '$TMP/out'"
check "dry run: new variables listed" bash -c "grep -qx '  NEW_SETTING' '$TMP/out' && grep -qx '  OTHER_NEW' '$TMP/out'"
check "dry run: a new variable set in .env is marked" grep -qx '  RAVE_DOMAIN_ALIAS (already set in .env)' "$TMP/out"
check "dry run: old variables not listed" bash -c "! grep -qx '  RAVE_DOMAIN' '$TMP/out'"
check "dry run: would restart dovecot" grep -q 'restart dovecot' "$TMP/out"

# The update.
: >"$FAKE_LOG"
check "update: runs" bash -c "bash '$S/rave-stack' update >'$TMP/out' 2>&1"
check "update: .env untouched" test "$env_sum" = "$(sha256sum <"$S/.env")"
check "update: changed file replaced" cmp -s "$R9/dovecot/dovecot.conf" "$S/dovecot/dovecot.conf"
check "update: .env.example replaced" cmp -s "$R9/.env.example" "$S/.env.example"
check "update: missing file added" cmp -s "$R9/tika/tika-config-ocr.xml" "$S/tika/tika-config-ocr.xml"
check "update: edited file kept" grep -q '# my own change' "$S/docker-compose.yml"
check "update: the release's beside it" cmp -s "$R9/docker-compose.yml" "$S/docker-compose.yml.new"
check "update: scripts stay executable" test -x "$S/dovecot/start.sh" -a -x "$S/rave-stack"
check "update: manifest written" grep -q "  dovecot/dovecot.conf$" "$S/.rave-stack.sums"
check "update: pulled with .env's COMPOSE_FILE" grep -q 'pull --ignore-buildable | COMPOSE_FILE=docker-compose.yml:compose.ocr.yml$' "$FAKE_LOG"
check "update: up -d" grep -q 'up -d --build | COMPOSE_FILE=docker-compose.yml:compose.ocr.yml$' "$FAKE_LOG"
check "update: dovecot restarted" grep -q 'restart dovecot' "$FAKE_LOG"
check "update: tika not restarted (only its OCR image changed)" bash -c "! grep -q 'restart tika' '$FAKE_LOG'"
check "update: status shown" grep -q 'ps --format' "$FAKE_LOG"
check "update: no stray files" bash -c "! find '$S' -name '*.rave-stack-tmp' -o -name '.env.example.before*' | grep -q ."

# Again: nothing to replace; the edited file is still the admin's.
rm "$S/docker-compose.yml.new"
before=$(tree_sum "$S")
: >"$FAKE_LOG"
check "again: runs" bash -c "bash '$S/rave-stack' update 0.9.0 >'$TMP/out' 2>&1"
check "again: nothing changed (but the manifest's date)" diff <(grep -v 'rave-stack.sums$' <<<"$before") <(tree_sum "$S" | grep -v 'rave-stack.sums$')
check "again: edited file kept without a new .new" bash -c "grep -q '# my own change' '$S/docker-compose.yml' && grep -q '1 changed here that v0.9.0 does not change' '$TMP/out'"
check "again: no restart" bash -c "! grep -q ' restart ' '$FAKE_LOG'"

# A file changed after an update (the manifest knows the release's version): kept.
echo "# tuned" >>"$S/tika/tika-config.xml"
check "after an update: dry run" bash -c "bash '$S/rave-stack' update v0.8.0 --dry-run >'$TMP/out' 2>&1"
check "after an update: dovecot.conf back to 0.8.0 would be updated" grep -q 'dovecot/dovecot.conf: would be updated' "$TMP/out"
check "after an update: own change the release does not touch: kept quietly" bash -c "! grep -q 'tika-config.xml' '$TMP/out' && grep -q '1 changed here that v0.8.0 does not change' '$TMP/out'"

# A release with a newer rave-stack: that one runs the update.
R10=$(release v1.0.0)
mkdir -p "$R10"
cp -R "$R9/." "$R10/"
sed -i 's|^cmd_update() {$|&\n  echo "THE NEW RAVE-STACK RUNS"|' "$R10/rave-stack"
check "newer rave-stack: runs" bash -c "bash '$S/rave-stack' update 1.0.0 --dry-run >'$TMP/out' 2>&1"
check "newer rave-stack: it ran" grep -q 'THE NEW RAVE-STACK RUNS' "$TMP/out"
check "newer rave-stack: on this stack" grep -q "to v1.0.0 (dry run" "$TMP/out"
check "newer rave-stack: would replace this one" grep -q 'rave-stack: would be updated' "$TMP/out"
check "newer rave-stack: no temporary copy left" bash -c "! ls '${TMPDIR:-/tmp}'/rave-stack.* 2>/dev/null | xargs -r grep -l 'THE NEW RAVE-STACK RUNS' | grep -q ."
check "no such release: fails" bash -c "! bash '$S/rave-stack' update 7.7.7 --dry-run >/dev/null 2>&1"
check "not a version: fails" bash -c "! bash '$S/rave-stack' update banana --dry-run >/dev/null 2>&1"

# --- A git checkout of the repository at 0.8.0 ---------------------------------------
if command -v git >/dev/null; then
  export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
  O=$TMP/origin
  mkdir -p "$O/deploy"
  git init -q -b main "$O"
  cp -R "$R8" "$O/deploy/stack"
  printf '.env\n' >"$O/.gitignore"
  git -C "$O" add -A && git -C "$O" commit -qm 0.8.0 && git -C "$O" tag v0.8.0
  C=$TMP/clone
  git clone -q "$O" "$C"
  cp -R "$R9/." "$O/deploy/stack/"
  git -C "$O" add -A && git -C "$O" commit -qm 0.9.0 && git -C "$O" tag v0.9.0
  G=$C/deploy/stack
  cp "$S/.env" "$G/.env"
  echo "# my own change" >>"$G/docker-compose.yml" # the release changes it too
  echo "# my own proxy" >>"$G/Caddyfile"           # the release does not
  head8=$(git -C "$C" rev-parse HEAD)

  : >"$FAKE_LOG"
  check "git dry run: runs" bash -c "bash '$G/rave-stack' update --dry-run >'$TMP/out' 2>&1"
  check "git dry run: HEAD unchanged" test "$head8" = "$(git -C "$C" rev-parse HEAD)"
  check "git dry run: no .new" test ! -e "$G/docker-compose.yml.new"
  check "git dry run: no docker" test ! -s "$FAKE_LOG"
  check "git dry run: says it would move main" grep -q 'would move main from .* to v0.9.0' "$TMP/out"
  check "git dry run: conflict reported" grep -q 'deploy/stack/docker-compose.yml: changed here, so kept' "$TMP/out"
  check "git dry run: new variables listed" grep -qx '  NEW_SETTING' "$TMP/out"

  check "git update: runs" bash -c "bash '$G/rave-stack' update >'$TMP/out' 2>&1"
  check "git update: main at v0.9.0" test "$(git -C "$C" rev-parse HEAD)" = "$(git -C "$C" rev-parse 'v0.9.0^{commit}')"
  check "git update: still on main" test "$(git -C "$C" symbolic-ref --short HEAD)" = main
  check "git update: release's dovecot.conf" cmp -s "$R9/dovecot/dovecot.conf" "$G/dovecot/dovecot.conf"
  check "git update: edited file kept" grep -q '# my own change' "$G/docker-compose.yml"
  check "git update: the release's beside it" cmp -s "$R9/docker-compose.yml" "$G/docker-compose.yml.new"
  check "git update: other local change carried" grep -q '# my own proxy' "$G/Caddyfile"
  check "git update: .env untouched" test "$env_sum" = "$(sha256sum <"$G/.env")"
  check "git update: dovecot restarted" grep -q 'restart dovecot' "$FAKE_LOG"
  check "git update: no manifest in a checkout" test ! -e "$G/.rave-stack.sums"

  check "git again: at the tag already" bash -c "bash '$G/rave-stack' update >'$TMP/out' 2>&1 && grep -q 'at v0.9.0 or newer' '$TMP/out'"
  git -C "$C" -c user.name=t -c user.email=t@example.com commit -qam "local commit"
  git -C "$O" commit -q --allow-empty -m 1.0.0 && git -C "$O" tag v1.0.0
  check "git, local commits: refused with advice" bash -c "! bash '$G/rave-stack' update 1.0.0 >'$TMP/out' 2>&1 && grep -q 'git merge v1.0.0' '$TMP/out'"
fi

echo
echo "$PASS passed, $FAIL failed"
((FAIL == 0))
