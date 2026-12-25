# Reporters: reading Antigravity on another computer

Antigravity's limits can only be read where Google's `agy` program is installed and signed in. If that is not the server, a small script on that computer, the reporter, sends them.

## Set it up

You need Node.js 20 or newer on that computer, and `agy` signed in.

1. On the server's page, open Settings, Feeds. Under **Where Antigravity is read**, choose **Add a computer**.
2. Give it a name, choose its system, and check the server's address. It must open from that computer.
3. Copy the first command and run it there. It downloads `reporter.mjs` from your server, saves the address and token in a file only you can read, and sends the first report. Settings says when it has arrived.
4. Run the second command there. It **prints** the commands for a check every five minutes, with Task Scheduler, launchd or a systemd user timer. It does not run them. Copy and run what it prints.

The token is shown only once. If you lose it, revoke the computer and add it again.

## Options

```
node reporter.mjs --help
```

| Option | What it does |
| --- | --- |
| `--once` | Check once, send, and stop. This is the default |
| `--every <min>` | Keep running and check every 1 to 60 minutes. With `--install`, sets the schedule |
| `--dry-run` | Show what would be sent, without sending it |
| `--install` | Print the commands that schedule it |
| `--resume` | Start again after a pause |
| `--server <url>`, `--save` | Set the server, and remember it |

Set `AGY_BIN` to the full path of `agy` if it is not found. Prefer the variable `USAGE_REPORTER_TOKEN` to `--token`, because other programs can see command lines.

Exit codes: `0` sent, `1` agy gave no reading, `2` wrong options, `3` the server did not accept the report.

## Where its files are

| System | Script | Settings |
| --- | --- | --- |
| Linux, macOS | `~/.local/share/usage-reporter/reporter.mjs` | `~/.config/usage-reporter` |
| Windows | `%LOCALAPPDATA%\usage-reporter\reporter.mjs` | `%APPDATA%\usage-reporter` |

## If it pauses

The reporter follows the same rules as the server ([how Antigravity is read](providers.md#how-antigravity-is-read)). After a run that was not a free usage report, it leaves `agy` alone, even after a restart. Start `agy` yourself, check that it is signed in, and run the reporter once with `--resume`. That can cost at most one turn.

## Security

- Each computer has its own token. It can send Antigravity readings and nothing else.
- The server keeps only a hash of it. **Revoke** in Settings stops it at once.
- Over plain `http://` the token crosses your network unencrypted. Use it at home or over a private network.
- If the server has `agy` as well, the newest reading is shown.
