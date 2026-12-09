#!/bin/sh
# Chat profile (experimental): starts a mautrix bridge (BRIDGE=whatsapp,
# signal) with the registration and secrets chat/init.sh made. The bridge's
# own example config is the base; the settings below are applied on every
# start, the rest can be changed in the bridge's /data/config.yaml.
set -eu
: "${BRIDGE:?}"
. "/chat-config/$BRIDGE/bridge.env"
export BRIDGE SERVER_NAME PORT AS_TOKEN HS_TOKEN SHARED_SECRET

cp "/chat-config/$BRIDGE/registration.yaml" /data/registration.yaml
[ -f /data/config.yaml ] || "/usr/bin/mautrix-$BRIDGE" -e -c /data/config.yaml

# Applied on every start. The bot gets no avatar: its default one is on
# another server, which this homeserver cannot reach.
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
  .logging.min_level = "info" |
  .logging.writers = [{"type": "stdout", "format": "pretty"}]
' /data/config.yaml

# The name the phone shows under linked devices.
case $BRIDGE in
  whatsapp) yq -I4 e -i '.network.os_name = "Rave"' /data/config.yaml ;;
  signal) yq -I4 e -i '.network.device_name = "Rave"' /data/config.yaml ;;
esac

exec /docker-run.sh
