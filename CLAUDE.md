# CLAUDE.md

Guidance for AI assistants working in this repository.

## Alke Network activity log

Major milestones of this repo's network-related work go to the central **Alke Network activity log** (Firestore
`network_log`, project `amid-7592b`). Kedo and other AIs read it to see each week's activity — network, dev, team,
foundation, community — and pick from it for updates and emails. When something major here becomes real (deployed,
released, a contract deployed, a decision made), log it once, as project `alke-app`:

```
node tools/network-log.mjs add \
  --area dev --project alke-app --status live \
  --title "One plain line" --summary "1-3 plain sentences: what changed for people." [--public]
```

- **Catch up first:** when you start working in this repo (or when asked to check the log), run
  `node tools/network-log.mjs list --project alke-app --days 60` and compare it with `git log` since the last entry.
  If major milestones are missing, list them for the person in one short message and log only the ones they
  approve. Nothing missing → say nothing.
- Major only: not small fixes, refactors, tests or work in progress. Kedo's own work (emails, operations) logs as project `kedo`.
- `--area`: network · dev · team · foundation · community. `--status`: live · in_development · planned · done.
- `--public` only when the community may read it (Kedo may use it in emails); without it, it stays team only.
- Plain words. No personal data (members' names, emails, wallet addresses, IDs), keys, ALKE amounts or price talk;
  the command refuses most of these. `--dry` checks an entry without saving it.
- Tell the person you're working with what you logged; unsure whether it's major or public? Ask them first.
- This week so far: `node tools/network-log.mjs list --days 7`. Full rules: `tools/NETWORK_LOG.md`.
