# Backup and restore

There are two things you may want to keep.

## Your settings

This covers the title, look, feeds with their names and marks, monthly subscription prices, quiet hours and alert choices. It contains **no keys, passwords, tokens, alert addresses or usage**. Keep it private if you have entered subscription prices.

Set `SERVER` to your server's address and `QUOTA_TOKEN` to the [machine token](security.md#tokens-for-programs). Then save the file:

```bash
curl -fsS -H "X-Quota-Token: $QUOTA_TOKEN" "$SERVER/api/config/backup" -o usage-monitor-settings.json
```

If you are signed in, opening `/api/config/backup` in the browser downloads it too.

See what restoring it would change, without changing anything:

```bash
curl -fsS -X POST -H "X-Quota-Token: $QUOTA_TOKEN" -H "Content-Type: application/json" \
  --data-binary @usage-monitor-settings.json "$SERVER/api/config/backup?dryRun=1"
```

Leave out `?dryRun=1` to restore. A file with a mistake in it changes nothing, and the answer says what is wrong.

## Everything

To move to another computer or keep your history, copy the whole data folder: `data/`, the `/data` volume with Docker, or `~/usage-monitor-data` on a phone. [What is in it](settings.md#data-files).

1. Stop the server.
2. Copy the folder.
3. Start the server again.

> This copy contains your provider keys and the password hash. Protect it as you would protect the keys.

With Docker, from the project folder:

```bash
(
  set -eu
  umask 077
  backup=$(mktemp -d "$HOME/usage-monitor-backup-XXXXXX")
  docker compose stop
  trap 'docker compose start' EXIT
  docker compose cp usage-monitor:/data "$backup/data"
  printf 'Private backup in %s\n' "$backup"
)
```

To restore, stop the server, put the files back, and start it.
