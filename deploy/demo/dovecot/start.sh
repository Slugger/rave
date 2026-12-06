#!/bin/sh
# Starts the demo's Dovecot: writes the one user (DEMO_USER, DEMO_PASSWORD)
# to the tmpfs passwd-file and runs Dovecot in the foreground.
set -eu
: "${DEMO_USER:?}" "${DEMO_PASSWORD:?}"
case $DEMO_USER in *:* | *' '*) echo "DEMO_USER must be a plain address" >&2; exit 1 ;; esac
case $DEMO_PASSWORD in *:*) echo "DEMO_PASSWORD must not contain ':'" >&2; exit 1 ;; esac
umask 077
mkdir -p /etc/dovecot/auth /run/dovecot-state
printf '%s:{PLAIN}%s::::::\n' "$(echo "$DEMO_USER" | tr 'A-Z' 'a-z')" "$DEMO_PASSWORD" > /etc/dovecot/auth/passwd
exec /dovecot/sbin/dovecot -F
