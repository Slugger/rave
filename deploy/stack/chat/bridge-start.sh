#!/bin/sh
# Chat profile (experimental): starts a mautrix bridge (BRIDGE=whatsapp,
# signal) with the registration and secrets chat/init.sh made. The bridge's
# own example config is the base; the settings below are applied on every
# start, the rest can be changed in the bridge's /data/config.yaml.
set -eu
: "${BRIDGE:?}"
. "/chat-config/$BRIDGE/bridge.env"
export BRIDGE SERVER_NAME PORT AS_TOKEN HS_TOKEN SHARED_SECRET DOUBLE_PUPPET_TOKEN

cp "/chat-config/$BRIDGE/registration.yaml" /data/registration.yaml
[ -f /data/config.yaml ] || "/usr/bin/mautrix-$BRIDGE" -e -c /data/config.yaml

# Applied on every start. The bot gets no avatar: its default one is on
# another server, which this homeserver cannot reach. Double puppeting uses
# the token of chat/init.sh's "doublepuppet" appservice: what a user sends
# from their phone appears as sent by their own Matrix account.
yq -I4 e -i '
  .homeserver.address = "http://matrix:8008" |
  .homeserver.domain = strenv(SERVER_NAME) |
  .homeserver.software = "standard" |
  .appservice.address = "http://mautrix-" + strenv(BRIDGE) + ":" + strenv(PORT) |
  .appservice.public_address = "" |
  .appservice.hostname = "0.0.0.0" |
  .appservice.port = env(PORT) |
  .appservice.id = strenv(BRIDGE) |
  .appservice.bot.avatar = "" |
  .appservice.as_token = strenv(AS_TOKEN) |
  .appservice.hs_token = strenv(HS_TOKEN) |
  .database.type = "sqlite3-fk-wal" |
  .database.uri = "file:/data/mautrix-" + strenv(BRIDGE) + ".db?_txlock=immediate" |
  .bridge.permissions = {} |
  .bridge.permissions[strenv(SERVER_NAME)] = "user" |
  .provisioning.shared_secret = strenv(SHARED_SECRET) |
  .matrix.federate_rooms = false |
  .encryption.allow = false |
  .encryption.default = false |
  .encryption.require = false |
  .double_puppet.servers = {} |
  .double_puppet.secrets = {} |
  .double_puppet.secrets[strenv(SERVER_NAME)] = "as_token:" + strenv(DOUBLE_PUPPET_TOKEN) |
  .logging.min_level = "info" |
  .logging.writers = [{"type": "stdout", "format": "pretty"}] |
  .backfill.enabled = true |
  .backfill.max_initial_messages = 50 |
  .backfill.max_catchup_messages = 500 |
  .backfill.threads.max_initial_messages = 50 |
  .backfill.queue.enabled = false
' /data/config.yaml

# The name the phone shows under linked devices. WhatsApp also sends its
# recent history after a login (about three months; no full sync): the
# newest 100 conversations become rooms at once, the others when a message
# arrives, each with its last 50 messages (backfill above). Signal gives a
# linked device no history, so there only missed messages are caught up.
# Ghost names without the " (WA)" suffix (Rave shows the network itself).
# The names saved in the phone's contacts only with CONTACT_NAMES=true
# (CHAT_CONTACT_NAMES in .env): a ghost is shared by every user of the
# server, so the others would see one user's names for their contacts. Off,
# someone WhatsApp knows no push name for is named by their number, and Rave
# shows the user's own contact for that number instead.
WA_NAME='.BusinessName .PushName .Phone .RedactedPhone'
SIGNAL_NAME='.ProfileName .PhoneNumber .Username'
if [ "${CONTACT_NAMES:-false}" = true ]; then
  WA_NAME=".FullName $WA_NAME"
  SIGNAL_NAME=".Nickname .ContactName $SIGNAL_NAME"
fi
export WA_TEMPLATE="{{or $WA_NAME \"Unknown user\"}}"
export SIGNAL_TEMPLATE="{{or $SIGNAL_NAME \"Unknown user\"}}"
case $BRIDGE in
  whatsapp) yq -I4 e -i '
    .network.os_name = "Rave" |
    .network.displayname_template = strenv(WA_TEMPLATE) |
    .network.history_sync.max_initial_conversations = 100 |
    .network.history_sync.request_full_sync = false
  ' /data/config.yaml ;;
  signal) yq -I4 e -i '
    .network.device_name = "Rave" |
    .network.displayname_template = strenv(SIGNAL_TEMPLATE)
  ' /data/config.yaml ;;
esac

exec /docker-run.sh
