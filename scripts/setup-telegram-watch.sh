#!/usr/bin/env bash
# Configure the independent Linux watcher without putting credentials in Git,
# shell history, service environment variables, or command-line arguments.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
unit=usage-monitor-watch.service
config=${XDG_CONFIG_HOME:-"$HOME/.config"}
directory="$config/usage-monitor-watch"
dropin="$config/systemd/user/$unit.d"
systemctl --user is-active --quiet usage-monitor-watch.timer || {
  echo "Start usage-monitor-watch.timer first." >&2
  exit 1
}
mkdir -p "$directory" "$dropin"
chmod 700 "$directory"
stage=$(mktemp -d "$directory/telegram-XXXXXX")
trap 'rm -rf "$stage"' EXIT
read -rs -p "Telegram bot token: " token
printf '\n'
read -rs -p "Destination chat ID: " chat
printf '\n'
printf '%s' "$token" > "$stage/telegram-token"
printf '%s' "$chat" > "$stage/telegram-chat"
unset token chat
topic=""
if [[ ${1:-} == --with-topic ]]; then
  read -rs -p "Destination topic ID: " topic
  printf '\n'
fi
printf '%s' "$topic" > "$stage/telegram-topic"
unset topic
# Exercise systemd credential loading and Telegram before switching the timer.
systemd-run --user --wait --pipe --collect --quiet \
  --setenv=TELEGRAM_TOPIC=1 \
  -p "LoadCredential=telegram-topic:$stage/telegram-topic" \
  -p "LoadCredential=telegram-token:$stage/telegram-token" \
  -p "LoadCredential=telegram-chat:$stage/telegram-chat" \
  "$(command -v node)" "$PWD/scripts/health-watch.mjs" --test-telegram
cat > "$stage/telegram.conf" <<'UNIT'
[Service]
Environment=TELEGRAM_ALERTS=1
Environment=TELEGRAM_TOPIC=1
LoadCredential=telegram-topic:%E/usage-monitor-watch/telegram-topic
Environment=DESKTOP_ALERTS=0
LoadCredential=telegram-token:%E/usage-monitor-watch/telegram-token
LoadCredential=telegram-chat:%E/usage-monitor-watch/telegram-chat
UNIT
mv "$stage/telegram-topic" "$stage/telegram-token" "$stage/telegram-chat" "$directory/"
mv "$stage/telegram.conf" "$dropin/telegram.conf"
systemctl --user daemon-reload
systemctl --user start "$unit"
echo "Telegram reliability alerts enabled."
