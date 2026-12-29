@AGENTS.md

Follow the stabilization notes in AGENTS.md and the staged procedure in [Upgrading](docs/upgrading.md).

For the 0.2.0 web rollout, follow the verification and data-handling notes in AGENTS.md. Firmware acceptance is separate.

For unattended polling and local health notifications, see the December 26 reliability entry in AGENTS.md and [Alerts](docs/alerts.md). Keep CLI sign-in interactive.

The preferred watcher destination is Telegram. See [local setup](docs/alerts.md#telegram-for-reliability-notices). Verify delivery before changing the active destination.

Telegram delivery is verified for the independent watcher using the existing bot and topic. Keep Hermes offline and use the topic-aware setup when rotating credentials.

See [daily budgets](docs/settings.md#todays-budget) and [Telegram quota alerts](docs/alerts.md#telegram-quota-notifications). The watcher and quota service use separate processes.

[Telegram guidance](docs/alerts.md#telegram-guidance) is opt-in per installation. The server reuses the existing topic and alert book. Test with mocked delivery, separate from the reliability watcher.

[Subscription review](docs/settings.md#subscription-review) uses observed resets, full history and one monthly price per plan. Keep the weekly Telegram report opt-in. The review total represents monthly charges, never guaranteed savings.

A [second watcher](docs/alerts.md#a-second-watcher-on-another-machine) on the Orange Pi reports when treehouse1 itself is unreachable. It runs a copied script, so update that copy after editing `scripts/health-watch.mjs`.
