# Alke Network activity log

One central log of major milestones across everything network-related, so Kedo (and any AI or person) can see
what happened each week — on the network, in development, in the team, at the Foundation and in the community —
and pick from it for updates and emails.

- **Where:** Firestore `network_log` in project `amid-7592b` (shared by Nuru, the ALKE app and AlkeShop). One doc
  per milestone. **Private:** there is no client rule and no public page. Only the command below (this machine's
  admin credentials), Cloud Functions, and AI agents holding their own key (see "Agent access") can reach it.
- **Command:** `tools/network-log.mjs` in this repo. It borrows `firebase-admin` from `functions/node_modules` and
  the machine's Google credentials, so it runs from any repo by its path (`<alke-app>` = your local copy of this
  repo; AIs find the path in their local instructions):

```
node <alke-app>/tools/network-log.mjs add \
  --area dev --project nuru --status live \
  --title "Meeting invites can be shared again" \
  --summary "Members can re-share a meeting invite, share it outside Nuru and remind people who haven't answered." \
  --public
node ".../tools/network-log.mjs" list --days 7          # this week, grouped by area
node ".../tools/network-log.mjs" add ... --dry          # check an entry without saving
```

## Fields

| Field | Values |
|---|---|
| `area` | `network` (chain, nodes, contracts, bridge, protocol, Kedo's operations) · `dev` (apps, sites, tools) · `team` · `foundation` · `community` (events, growth, partnerships, campaigns) |
| `project` | short lowercase name: `alke-app`, `alke-network-site`, `kedo`, `alkebuleum-docs`, `alkebuleum-org`, `foundation`, `council`, `nuru`, `nuru-web`, `nuruai-org`, `jollofswap`, `jollofswap-contracts`, `jollofswap-bridge`, `alkeshop`, `ugov` |
| `status` | `live` (people can use it now) · `in_development` · `planned` · `done` (non-product work: an event held, a decision made) |
| `title` | one plain line, at most 120 characters |
| `summary` | 1–3 plain sentences: what changed for people, at most 600 characters |
| `public` | set `--public` only when it's fine for the community to read (Kedo may use it in emails). Without it: team only |
| `link`, `by`, `at` | optional: an https link (a release, a post), who logged it (default `ai:<project>`), the day (default today) |
| `week` | filled in: ISO week, e.g. `2026-W50` |

## What belongs here

**Log:** something going live or being deployed to people; a release or store build; a contract deployed or
upgraded; a network change (nodes, RPC, bridge, chain config); a security fix worth knowing about (team only);
a decision or Foundation / team / community event that changes direction.

**Don't log:** small fixes, refactors, tests, work-in-progress commits, things only one developer would care
about, or work that isn't about Alke Network and its apps.

## Rules (the command checks most of them)

- Plain words, written for a member of the community, not for a developer.
- Say what's **live** and what's **in development** — never present planned work as done.
- No personal data: no names of members, emails, wallet addresses, AINs or Nuru IDs. No keys or secrets.
- No prices, returns, exchange or listing talk (ALKÉ brand voice). Amounts, coin (500 ALKE, 2k MAH) or money ($450.00,
  1,200 cedis), are allowed only in team-only entries (budgets, treasury, cash on hand); the log refuses them in public ones.
- One entry per milestone: the command refuses the same title from the same project within 3 days (`--force`).
- Log it once the milestone is real (deployed, shipped, held) and tell the person you're working with what you
  logged. Unsure whether it's major, or whether it's public? Ask them.

## Team reports (people, not code): kedo.im

The team logs its activity in **Kedo** (kedo.im/admin → Alke Network → Reports), not in the ALKÉ app. Each person
signs in to Kedo with their own login; an admin gives them their projects and roles there (Media: posts and accounts;
Lead: reports, with the report types they may file: foundation, community activity, ambassador activity, team
activity). Kedo writes the entries through its own key, which has the `team` scope: entries are signed
`team:kedo:<Kedo user id>` with the person's name in `byName`, project `alke-network`, and the report type in `kind`
(`foundation`, `community`, `ambassadors`, `team`).

- **Public:** a lead may tick "may be shared with the community"; otherwise team only. Admins change it later, on any entry.
- **Editing:** people change or remove their own reports for 7 days; admins any team report.
- **The `team` scope** (Kedo's key only) lets a key pass `person` + `byName` when adding, `PATCH ?id=` an entry's
  `public` (any entry) or fields (its own team entries) and `DELETE ?id=` its own team entries. Kedo checks who may.
  Daily cap for a team key: 300 (Kedo caps each person at 30).

## Catching up (on demand)

There's no schedule: the log is caught up whenever someone starts working in a tracked repo with an AI. At the start,
the AI runs `list --project <name> --days 60`, compares it with `git log` since the last entry, and if major
milestones are missing, lists them in one short message. It logs only the ones the person approves; nothing missing
→ it says nothing. Asking "check the log" does the same at any time.

## Agent access (private, one key per agent)

AI agents that don't run on this machine (Kedo or Puvv elsewhere, an agent on another developer's machine, a
bot) use the private endpoint with their own key. A key reaches this log only, nothing else in the project.

```
https://us-central1-amid-7592b.cloudfunctions.net/alkeNetworkLog
Authorization: Bearer nlk_…

GET  ?days=7&area=dev&project=nuru        → {"days":7,"entries":[{id, at, week, area, project, status, title, summary, public, link?, by}]}
POST {"area","project","status","title","summary","public"?,"link"?,"at"?:"YYYY-MM-DD"}
                                          → 201 {"id","week"} · 400 {problems} · 409 already logged · 429 daily cap
```

Keys (made and managed only from this machine; the key is shown once and never stored, only its hash):

```
node tools/network-log.mjs keys create --name kedo --scopes read,write,team   # read, write; team = writes for people (Kedo)
node tools/network-log.mjs keys create --name partner-bot --scopes read --public-only
node tools/network-log.mjs keys list                                       # who, last used, writes
node tools/network-log.mjs keys revoke --name kedo                         # stops it at once (401)
```

- An agent's entries are signed `agent:<name>`; the same rules apply, and each key can add at most 30 entries a day.
- `--public-only` keys see only entries marked public. Others see team-only entries too: give those only to the team's own agents.
- Store keys as secrets (e.g. Firebase / GitHub secrets, a password manager), never in a repo or a chat.

Keys in use: run `keys list` (names, access, last use). Where each key is stored is noted with its agent's own
setup, never here.
