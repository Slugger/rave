#!/usr/bin/env python3
"""Upload an Android App Bundle to a Google Play track (Android Publisher API v3).

Standard library only; the service-account JWT is signed with `openssl`.

    scripts/play-upload.py --key sa.json --aab app-release.aab [--track internal]
                           [--status completed|draft] [--notes "sv-SE=...;en-US=..."]
    scripts/play-upload.py --key sa.json --check     # access check: open and discard an edit

The service account needs release permissions for the app in Play Console
(Users and permissions → the account → App permissions).
"""

import argparse
import base64
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

PACKAGE = "se.sensnology.rave"
SCOPE = "https://www.googleapis.com/auth/androidpublisher"
API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications"
UPLOAD_API = "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications"


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def access_token(key: dict) -> str:
    now = int(time.time())
    header = b64url(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = b64url(json.dumps({
        "iss": key["client_email"], "scope": SCOPE, "aud": key["token_uri"],
        "iat": now, "exp": now + 3600,
    }).encode())
    signing_input = f"{header}.{claims}".encode()
    with tempfile.NamedTemporaryFile("w", delete=False) as pem:
        os.chmod(pem.name, 0o600)
        pem.write(key["private_key"])
    try:
        sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", pem.name],
                             input=signing_input, capture_output=True, check=True).stdout
    finally:
        os.unlink(pem.name)
    assertion = f"{header}.{claims}.{b64url(sig)}"
    body = urllib.parse.urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion,
    }).encode()
    with urllib.request.urlopen(urllib.request.Request(key["token_uri"], data=body)) as r:
        return json.load(r)["access_token"]


def call(token: str, method: str, url: str, body=None, raw=None, content_type=None):
    headers = {"Authorization": f"Bearer {token}"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    elif raw is not None:
        data = raw
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            text = r.read()
            return json.loads(text) if text else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        try:
            detail = json.loads(detail)["error"]["message"]
        except Exception:
            pass
        sys.exit(f"{method} {url.split('?')[0]}: HTTP {e.code}: {detail}")


def parse_notes(spec: str):
    notes = []
    for part in filter(None, (p.strip() for p in spec.split(";"))):
        lang, _, text = part.partition("=")
        notes.append({"language": lang.strip(), "text": text.strip()})
    return notes


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--key", required=True, help="service-account JSON")
    ap.add_argument("--aab", help="the .aab to upload")
    ap.add_argument("--track", default="internal", help="internal, alpha, beta or production")
    ap.add_argument("--status", default="completed", choices=["completed", "draft"],
                    help="draft while the app itself is still a draft in Play Console")
    ap.add_argument("--notes", default="", help='release notes, "sv-SE=...;en-US=..."')
    ap.add_argument("--check", action="store_true", help="only check access")
    a = ap.parse_args()
    if not a.check and not a.aab:
        ap.error("--aab is required unless --check")

    with open(a.key) as f:
        key = json.load(f)
    token = access_token(key)
    base = f"{API}/{PACKAGE}"
    edit = call(token, "POST", f"{base}/edits", body={})["id"]
    try:
        if a.check:
            tracks = call(token, "GET", f"{base}/edits/{edit}/tracks").get("tracks", [])
            print(f"access ok as {key['client_email']}; tracks: "
                  + (", ".join(t["track"] for t in tracks) or "none yet"))
            return
        with open(a.aab, "rb") as f:
            bundle = call(token, "POST",
                          f"{UPLOAD_API}/{PACKAGE}/edits/{edit}/bundles?uploadType=media",
                          raw=f.read(), content_type="application/octet-stream")
        code = bundle["versionCode"]
        print(f"uploaded versionCode {code}")
        release = {"versionCodes": [str(code)], "status": a.status}
        if a.notes:
            release["releaseNotes"] = parse_notes(a.notes)
        call(token, "PUT", f"{base}/edits/{edit}/tracks/{a.track}",
             body={"track": a.track, "releases": [release]})
        call(token, "POST", f"{base}/edits/{edit}:commit")
        edit = None
        print(f"released versionCode {code} to {a.track} ({a.status})")
    finally:
        if edit:
            urllib.request.urlopen(urllib.request.Request(
                f"{base}/edits/{edit}", headers={"Authorization": f"Bearer {token}"}, method="DELETE"))


if __name__ == "__main__":
    main()
