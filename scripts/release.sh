#!/usr/bin/env bash
# The file edits of a Rave release (the maintainer's checklist), without
# committing anything. Run from anywhere in the repository.
#
#   scripts/release.sh bump X.Y.Z [--date YYYY-MM-DD] [--dry-run]
#       Before the release commit: the version in backend/Cargo.toml and
#       Cargo.lock, frontend/package.json; the rave-office image the stack's
#       editors and converter pin; the CasaOS app (images, version,
#       update_at); the CHANGELOG heading "## [X.Y.Z] – date" under
#       [Unreleased]. Commit the result as "Release X.Y.Z" and push it to
#       develop: its CI run is the release candidate.
#
#   scripts/release.sh after X.Y.Z [--dry-run]
#       Once the tag is promoted (release.yml): the umbrelOS app's images
#       pinned to the release's ghcr digests, and its version.
#
# Both are idempotent: run again, they change nothing. --dry-run prints
# what would change (a diff) and leaves the files alone.
set -euo pipefail

usage() { sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

cmd=${1:-}; version=${2:-}
[[ $cmd == bump || $cmd == after ]] || usage 2
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "release.sh: version X.Y.Z expected, got '$version'" >&2; exit 2; }
shift 2
dry=; date=$(date +%F)
while [[ $# -gt 0 ]]; do
  case $1 in
    --dry-run) dry=1 ;;
    --date) date=${2:?}; shift ;;
    -h|--help) usage ;;
    *) echo "release.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

root=$(git rev-parse --show-toplevel)
cd "$root"
owner=henrikekblad
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
changed=0

# edit <file> <command...>: the command reads the file on stdin and writes
# the new content on stdout; shown as a diff, written unless --dry-run.
edit() {
  local file=$1; shift
  "$@" < "$file" > "$work/new"
  if cmp -s "$file" "$work/new"; then
    echo "  $file: as it should be"
    return
  fi
  changed=1
  diff -u --label "a/$file" --label "b/$file" "$file" "$work/new" || true
  [[ -n $dry ]] || cat "$work/new" > "$file"
}

bump() {
  local v=$version
  edit backend/Cargo.toml sed -E "0,/^version = \"[^\"]*\"/s//version = \"$v\"/"
  edit backend/Cargo.lock awk -v v="$v" '
    prev == "name = \"rav-email-server\"" && /^version = / { $0 = "version = \"" v "\"" }
    { print; prev = $0 }'
  edit frontend/package.json sed -E "0,/^  \"version\": \"[^\"]*\"/s//  \"version\": \"$v\"/"
  for f in deploy/stack/compose.editors.yml deploy/stack/compose.convert.yml; do
    edit "$f" sed -E "s#(ghcr\.io/$owner/rave-office:)[0-9]+\.[0-9]+\.[0-9]+#\1$v#"
  done
  edit deploy/casaos/docker-compose.yml sed -E \
    -e "s#(image: ghcr\.io/$owner/rave(-office)?:)[0-9]+\.[0-9]+\.[0-9]+\$#\1$v#" \
    -e "s#^(  version: )\"[0-9]+\.[0-9]+\.[0-9]+\"#\1\"$v\"#" \
    -e "s#^(  update_at: )\"[0-9-]+\"#\1\"$date\"#"
  # The entries under [Unreleased] become the release's: its heading goes
  # right below (once).
  if grep -q "^## \[$v\]" CHANGELOG.md; then
    echo "  CHANGELOG.md: has [$v] already"
  else
    edit CHANGELOG.md awk -v h="## [$v] – $date" '
      { print }
      !done && /^## \[Unreleased\]/ { print ""; print h; done = 1 }'
  fi
}

# The digest of a public ghcr image tag (the multi-arch index).
digest() { # <repository> <tag>
  local repo=$1 tag=$2 token d
  token=$(curl -fsS "https://ghcr.io/token?scope=repository:$repo:pull" | sed -E 's/.*"token":"([^"]*)".*/\1/')
  d=$(curl -fsSI -H "Authorization: Bearer $token" \
    -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' \
    "https://ghcr.io/v2/$repo/manifests/$tag" | tr -d '\r' | sed -n 's/^[Dd]ocker-[Cc]ontent-[Dd]igest: //p')
  [[ $d == sha256:* ]] || { echo "release.sh: no digest for ghcr.io/$repo:$tag (is it promoted and public?)" >&2; exit 1; }
  echo "$d"
}

after() {
  local v=$version rave office
  rave=$(digest "$owner/rave" "$v")
  office=$(digest "$owner/rave-office" "$v")
  echo "  rave:$v@$rave"
  echo "  rave-office:$v@$office"
  edit deploy/umbrel/rave/docker-compose.yml sed -E \
    -e "s#(image: ghcr\.io/$owner/rave:)[^ ]+#\1$v@$rave#" \
    -e "s#(image: ghcr\.io/$owner/rave-office:)[^ ]+#\1$v@$office#"
  edit deploy/umbrel/rave/umbrel-app.yml sed -E "s#^version: \"[^\"]*\"#version: \"$v\"#"
  # CasaOS pins the tags (set by `bump`); check they are this release's.
  local images
  images=$(grep -E "image: ghcr\.io/$owner/rave(-office)?:" deploy/casaos/docker-compose.yml)
  if grep -vq ":$v\$" <<<"$images"; then
    echo "release.sh: deploy/casaos/docker-compose.yml does not use $v everywhere (run bump first)" >&2
    exit 1
  fi
}

"$cmd"
if [[ $changed == 0 ]]; then
  echo "Nothing to change for $version."
elif [[ -n $dry ]]; then
  echo "Dry run: nothing written."
fi
