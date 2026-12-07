#!/bin/sh
# Starts Dovecot for the Rave stack. Writes the storage settings from the
# environment (.env, through docker-compose.yml) to /etc/dovecot/stack.conf,
# which dovecot.conf includes, then runs Dovecot in the foreground.
#
# Runs as root in the dovecot/dovecot:*-root image; Dovecot itself switches to
# MAIL_UID:MAIL_GID for everything that touches mail.
set -eu

fail() {
  echo "rave-stack dovecot: $*" >&2
  exit 1
}

MAIL_UID=${MAIL_UID:-1000}
MAIL_GID=${MAIL_GID:-1000}
MAIL_HOME=${MAIL_HOME:-/srv/vmail/%\{user | domain\}/%\{user | username\}}
MAIL_PATH=${MAIL_PATH:-%\{home\}/Maildir}
MAIL_LAYOUT=${MAIL_LAYOUT:-maildir++}
MAIL_UTF8=${MAIL_UTF8:-no}
MAIL_INBOX_DIR=${MAIL_INBOX_DIR:-}
MAIL_FOLDERS_AUTO=${MAIL_FOLDERS_AUTO:-subscribe}
MAIL_QUOTA=${MAIL_QUOTA:-}

case $MAIL_UID in '' | *[!0-9]*) fail "MAIL_UID must be a number, not '$MAIL_UID'" ;; esac
case $MAIL_GID in '' | *[!0-9]*) fail "MAIL_GID must be a number, not '$MAIL_GID'" ;; esac
[ "$MAIL_UID" -ne 0 ] || fail "MAIL_UID must not be 0 (root)"
case $MAIL_LAYOUT in maildir++ | fs) ;; *) fail "MAIL_LAYOUT must be maildir++ or fs, not '$MAIL_LAYOUT'" ;; esac
case $MAIL_UTF8 in yes | no) ;; *) fail "MAIL_UTF8 must be yes or no, not '$MAIL_UTF8'" ;; esac
case $MAIL_FOLDERS_AUTO in no | create | subscribe) ;; *) fail "MAIL_FOLDERS_AUTO must be no, create or subscribe" ;; esac
case $MAIL_QUOTA in '' | [0-9]*[0-9KMGT]) ;; *) fail "MAIL_QUOTA is a size such as 10G, or empty for no quota" ;; esac
case $MAIL_INBOX_DIR in */* | .*) fail "MAIL_INBOX_DIR is one directory name below the Maildir (e.g. Inbox)" ;; esac

{
  echo "# Written by start.sh from the environment when the container starts. Edit .env, not this file."
  echo "mail_uid = $MAIL_UID"
  echo "mail_gid = $MAIL_GID"
  echo "mail_home = $MAIL_HOME"
  echo "mail_path = $MAIL_PATH"
  echo "mailbox_list_layout = $MAIL_LAYOUT"
  echo "mailbox_list_utf8 = $MAIL_UTF8"
  if [ -n "$MAIL_INBOX_DIR" ]; then
    echo "mail_inbox_path = $MAIL_PATH/$MAIL_INBOX_DIR"
  fi
  echo "namespace inbox {"
  for box in Sent Drafts Junk Trash Archive; do
    echo "  mailbox $box {"
    echo "    auto = $MAIL_FOLDERS_AUTO"
    echo "  }"
  done
  echo "}"
  if [ -n "$MAIL_QUOTA" ]; then
    # Optional per-user quota (count driver: no extra files). Rave and native
    # apps see it with GETQUOTAROOT; LMTP refuses mail over it, which Rave
    # treats as temporary (fetching waits and the mail stays at the source).
    echo "mail_plugins {"
    echo "  quota = yes"
    echo "}"
    echo "protocol imap {"
    echo "  mail_plugins {"
    echo "    imap_quota = yes"
    echo "  }"
    echo "}"
    echo "quota \"User quota\" {"
    echo "  driver = count"
    echo "  storage_size = $MAIL_QUOTA"
    echo "}"
    echo "quota_full_tempfail = yes"
  fi
} > /etc/dovecot/stack.conf

# The user list (./rave-stack adduser). Created empty on the first start;
# readable by root only (Dovecot's auth process runs as root).
umask 077
mkdir -p /etc/dovecot/auth
: >> /etc/dovecot/auth/passwd
# The doveadm API key Rave uses (dovecot.conf, "doveadm HTTP API"): 32 random
# bytes as hex, made once and kept on the volume, root-only like the list.
KEY_FILE=/etc/dovecot/auth/doveadm-api.key
if [ ! -s "$KEY_FILE" ]; then
  od -An -tx1 -N32 /dev/urandom | tr -d ' \n' > "$KEY_FILE.new"
  mv "$KEY_FILE.new" "$KEY_FILE"
fi
chmod 0600 "$KEY_FILE"
KEY=$(cat "$KEY_FILE")
case $KEY in '' | *[!0-9a-f]*) fail "$KEY_FILE must hold the key as hex (delete it to make a new one)" ;; esac
echo "doveadm_api_key = $KEY" >> /etc/dovecot/stack.conf
chmod 0600 /etc/dovecot/stack.conf
umask 022

# A new, empty mail volume belongs to root: hand its top directory to the mail
# user so Dovecot can create the users' homes. Only the top directory, and
# only when root owns it: an existing Maildir mounted from the host is never
# touched.
if [ "$(stat -c %u /srv/vmail)" = 0 ]; then
  chown "$MAIL_UID:$MAIL_GID" /srv/vmail
  chmod 0750 /srv/vmail
fi

# The sieve_before script that keeps fetched mail's read, starred and
# answered state (dovecot.conf, "Sieve and ManageSieve"; the same script as
# deploy/lxc/install.sh's). Compiled here: Dovecot cannot write next to it
# while delivering.
mkdir -p /etc/dovecot/sieve
cat > /etc/dovecot/sieve/rave-flags.sieve <<'SIEVE'
# Written by start.sh. Rave puts X-Rave-Flags on the fetched mail it
# delivers over LMTP (and removes any copy a message came with).
require "imap4flags";
if header :contains "X-Rave-Flags" "seen" { addflag "\\Seen"; }
if header :contains "X-Rave-Flags" "flagged" { addflag "\\Flagged"; }
if header :contains "X-Rave-Flags" "answered" { addflag "\\Answered"; }
SIEVE
/dovecot/bin/sievec /etc/dovecot/sieve/rave-flags.sieve || fail "the flags script (rave-flags.sieve) does not compile"

exec /dovecot/sbin/dovecot -F
