#!/bin/sh
# Chat profile (experimental): makes the homeserver's config, the bridges'
# appservice registrations and the secrets Rave reads. Runs before the
# homeserver on every `docker compose up`; secrets are made once and kept in
# the chat-config volume, everything else is written again from them, so a
# second run changes nothing.
#
#   /chat-config   continuwuity.toml, <bridge>/registration.yaml,
#                  <bridge>/bridge.env, secrets/ (only these containers)
#   /chat-secrets  what Rave reads: registration_token, bridges.json
#   /hs-data       the homeserver's database, read-only: empty on first start
set -eu
umask 077

CFG=/chat-config
OUT=/chat-secrets
SERVER_NAME=${MATRIX_SERVER_NAME:-chat.internal}
# The account that takes the homeserver's "first user" role (server admin),
# so no Rave user gets it. Its password stays in /chat-config.
ADMIN_LOCALPART=_rave_admin
# id:Name:port of each bridge (the provisioning API is on the appservice port).
BRIDGES="whatsapp:WhatsApp:29318 signal:Signal:29328"

mkdir -p "$CFG/secrets" "$OUT"

# secret <name>: a random token, made on the first run and kept.
secret() {
  f=$CFG/secrets/$1
  if [ ! -s "$f" ]; then
    head -c 96 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40 >"$f.tmp"
    [ "$(wc -c <"$f.tmp")" -eq 40 ] || { echo "chat-init: no randomness" >&2; exit 1; }
    mv "$f.tmp" "$f"
  fi
  cat "$f"
}

# put <file>: stdin to <file>, replaced in one step.
put() {
  cat >"$1.tmp"
  mv "$1.tmp" "$1"
}

esc_domain=$(printf '%s' "$SERVER_NAME" | sed 's/\./\\./g')
registration_token=$(secret registration_token)
admin_password=$(secret admin_password)

# Double puppeting: one more appservice, without a URL (the homeserver sends
# it nothing), whose token may act as any user of this server. The bridges
# use it to send what someone writes on their phone as that person's own
# Matrix account instead of as their ghost (mautrix "automatic double
# puppeting", double_puppet.secrets). Not exclusive: users still register
# normally. Only the bridges get the token (bridge.env).
dp_as_token=$(secret doublepuppet_as_token)
dp_hs_token=$(secret doublepuppet_hs_token)
dp_sender=$(secret doublepuppet_sender | tr 'A-Z' 'a-z')
mkdir -p "$CFG/doublepuppet"
put "$CFG/doublepuppet/registration.yaml" <<EOF
id: doublepuppet
url: null
as_token: $dp_as_token
hs_token: $dp_hs_token
sender_localpart: $dp_sender
rate_limited: false
namespaces:
  users:
  - regex: '^@.*:${esc_domain}\$'
    exclusive: false
  aliases: []
  rooms: []
EOF

admin_cmds="'''appservices register
\`\`\`
$(cat "$CFG/doublepuppet/registration.yaml")
\`\`\`''',
"
bridges_json=""
for b in $BRIDGES; do
  id=${b%%:*}
  rest=${b#*:}
  name=${rest%%:*}
  port=${rest#*:}
  as_token=$(secret "${id}_as_token")
  hs_token=$(secret "${id}_hs_token")
  shared=$(secret "${id}_provisioning")
  sender=$(secret "${id}_sender" | tr 'A-Z' 'a-z')
  mkdir -p "$CFG/$id"

  # Same shape as `mautrix-<id> -g` writes; the bot and ghost names are the
  # bridges' defaults (appservice.bot.username, appservice.username_template).
  put "$CFG/$id/registration.yaml" <<EOF
id: $id
url: http://mautrix-$id:$port
as_token: $as_token
hs_token: $hs_token
sender_localpart: $sender
rate_limited: false
namespaces:
  users:
  - regex: '^@${id}bot:${esc_domain}\$'
    exclusive: true
  - regex: '^@${id}_.*:${esc_domain}\$'
    exclusive: true
  aliases: []
  rooms: []
de.sorunome.msc2409.push_ephemeral: true
receive_ephemeral: true
EOF

  # Read by bridge-start.sh.
  put "$CFG/$id/bridge.env" <<EOF
SERVER_NAME='$SERVER_NAME'
PORT='$port'
AS_TOKEN='$as_token'
HS_TOKEN='$hs_token'
SHARED_SECRET='$shared'
DOUBLE_PUPPET_TOKEN='$dp_as_token'
EOF

  # Registering an appservice again with the same id replaces it, so this
  # runs on every start and picks up changed registrations.
  admin_cmds="$admin_cmds'''appservices register
\`\`\`
$(cat "$CFG/$id/registration.yaml")
\`\`\`''',
"

  [ -z "$bridges_json" ] || bridges_json="$bridges_json,"
  bridges_json="$bridges_json
  {\"id\":\"$id\",\"name\":\"$name\",\"provisioning_url\":\"http://mautrix-$id:$port/_matrix/provision\",\"shared_secret\":\"$shared\",\"bot_mxid\":\"@${id}bot:$SERVER_NAME\",\"ghost_prefix\":\"@${id}_\"}"
done

# A new database: create the admin account first. Until a first account
# exists Continuwuity accepts only a one-time token from its log, not
# registration_token. Only on the first start: creating it again would fail,
# and a failing startup command stops the server.
if [ -z "$(ls -A /hs-data 2>/dev/null)" ]; then
  admin_cmds="$admin_cmds\"users create-user $ADMIN_LOCALPART $admin_password\",
"
fi

put "$CFG/continuwuity.toml" <<EOF
# Written by chat/init.sh on every start; changes here are lost.
[global]
server_name = "$SERVER_NAME"
database_path = "/var/lib/continuwuity"
address = ["0.0.0.0"]
port = 8008
# Internal only: Rave and the bridges, no federation, no public port.
allow_federation = false
trusted_servers = []
allow_announcements_check = false
allow_registration = true
registration_token = "$registration_token"
new_user_displayname_suffix = ""
admin_execute = [
$admin_cmds]
EOF

put "$OUT/registration_token" <<EOF
$registration_token
EOF
put "$OUT/bridges.json" <<EOF
[$bridges_json
]
EOF

echo "chat-init: config for $SERVER_NAME ready (bridges: $BRIDGES)"
