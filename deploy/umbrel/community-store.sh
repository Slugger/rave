#!/bin/sh
# Writes an Umbrel community app store with Rave in it, from the app in
# deploy/umbrel/rave (the layout of the official store, getumbrel/umbrel-apps).
#
#   deploy/umbrel/community-store.sh OUT_DIR [STORE_ID] [STORE_NAME]
#
# OUT_DIR becomes the root of the store's git repository (umbrel-app-store.yml
# and the app's folder); push it anywhere umbrelOS can clone over https, and
# add that URL in umbrelOS: App Store, the "..." menu, Community App Stores.
# A community store prefixes every app's ID with its own ID (STORE_ID-rave),
# and names its icon and screenshots by URL. See docs/umbrel.md.
set -eu

out=${1:?usage: community-store.sh OUT_DIR [STORE_ID] [STORE_NAME]}
store=${2:-sensnology}
name=${3:-Rave}
here=$(cd "$(dirname "$0")" && pwd)
app="$store-rave"
assets=https://cdn.jsdelivr.net/gh/henrikekblad/rave@main

case $store in
  *[!a-z-]* | "") echo "STORE_ID: only a-z and dashes" >&2; exit 1 ;;
esac

mkdir -p "$out"
rm -rf "${out:?}/$app"
cp -R "$here/rave" "$out/$app"

printf 'id: "%s"\nname: "%s"\n' "$store" "$name" > "$out/umbrel-app-store.yml"

# The app's ID, and the container names umbrelOS derives from it
# (rave_web_1 becomes STORE_ID-rave_web_1).
sed -i.bak -e "s/^id: rave\$/id: $app/" "$out/$app/umbrel-app.yml"
sed -i.bak -e "s/rave_\([a-z]*\)_1/${app}_\1_1/g" "$out/$app/docker-compose.yml"

# Icon and screenshots by URL (the official store hosts its own), and the
# store's own repository as the submission.
sed -i.bak \
  -e "s|^gallery: \[\]\$|gallery:\\
  - $assets/deploy/casaos/screenshot-1.png\\
  - $assets/deploy/casaos/screenshot-2.png\\
  - $assets/deploy/casaos/screenshot-3.png|" \
  -e "s|^category: |icon: $assets/frontend/public/icon.svg\\
category: |" \
  -e "s|^submission: .*|submission: https://github.com/henrikekblad/rave/tree/main/deploy/umbrel|" \
  "$out/$app/umbrel-app.yml"
rm -f "$out/$app/umbrel-app.yml.bak" "$out/$app/docker-compose.yml.bak"

grep -q "^id: $app\$" "$out/$app/umbrel-app.yml"
grep -q "APP_HOST: ${app}_web_1" "$out/$app/docker-compose.yml"
echo "Wrote $out/umbrel-app-store.yml and $out/$app"
