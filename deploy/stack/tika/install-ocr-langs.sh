#!/bin/sh
# Install Tesseract language data for the given languages: Tesseract codes
# joined with '+' (swe+eng+deu). A code maps to the Debian/Ubuntu package
# tesseract-ocr-<code> with '_' as '-' (chi_sim → tesseract-ocr-chi-sim).
# Languages the image already has are skipped; an unknown code fails.
set -eu

langs=${1:?usage: install-ocr-langs swe+eng+...}
tessdata=$(dirname "$(find /usr/share/tesseract-ocr -name eng.traineddata | head -n 1)")
[ -d "$tessdata" ] || { echo "install-ocr-langs: no Tesseract language data found in this image" >&2; exit 1; }

case $langs in
  *[!A-Za-z0-9_+]* | +* | *+ | *++*)
    echo "install-ocr-langs: '$langs' is not a list of Tesseract language codes (e.g. swe+eng)" >&2
    exit 1
    ;;
esac

packages=""
for code in $(echo "$langs" | tr '+' ' '); do
  if [ -f "$tessdata/$code.traineddata" ]; then
    echo "install-ocr-langs: $code is already in the image"
    continue
  fi
  packages="$packages tesseract-ocr-$(echo "$code" | tr 'A-Z_' 'a-z-')"
done

[ -n "$packages" ] || exit 0

apt-get update -qq
missing=""
for p in $packages; do
  apt-cache show "$p" >/dev/null 2>&1 || missing="$missing ${p#tesseract-ocr-}"
done
if [ -n "$missing" ]; then
  echo "install-ocr-langs: unknown Tesseract language code(s):$missing (no package tesseract-ocr-<code>; see 'apt-cache search tesseract-ocr-')" >&2
  exit 1
fi
# shellcheck disable=SC2086
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $packages
rm -rf /var/lib/apt/lists/*

for code in $(echo "$langs" | tr '+' ' '); do
  [ -f "$tessdata/$code.traineddata" ] || {
    echo "install-ocr-langs: $code.traineddata is missing in $tessdata after installing" >&2
    exit 1
  }
done
echo "install-ocr-langs: Tesseract languages: $(tesseract --list-langs 2>/dev/null | tail -n +2 | tr '\n' ' ')"
