#!/usr/bin/env node
// The Alke Network activity log: one place where every network-related repo
// records its major milestones, so Kedo (and any AI or person) can see the
// week across network, dev, team, foundation and community — and pick from it
// for updates and emails. Firestore `network_log` (project amid-7592b),
// private: this command (this machine's admin credentials) and agents with
// their own key (the alkeNetworkLog endpoint). Rules: functions/network_log.js.
//
//   node tools/network-log.mjs add --area dev --project nuru --status live \
//     --title "Meeting invites can be shared again" \
//     --summary "Members can re-share a meeting invite, share it outside Nuru and remind people who haven't answered." \
//     [--public] [--link URL] [--by "ai:nuru"] [--at 2026-12-12] [--dry] [--force]
//   node tools/network-log.mjs list [--days 7] [--area dev] [--project nuru] [--public]
//   node tools/network-log.mjs keys create --name kedo --scopes read,write [--public-only]
//   node tools/network-log.mjs keys list
//   node tools/network-log.mjs keys revoke --name kedo
//
// See tools/NETWORK_LOG.md for what belongs here.
import { createRequire } from "node:module";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const log = await import(new URL("../functions/network_log.js", import.meta.url));
const { AREAS, addEntry, agentsCol, createAgentKey, duplicateOf, entryOf, isoWeek, listEntries, problems } = log;

function parse(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) {
      pos.push(k);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) opts[k.slice(2)] = true;
    else {
      opts[k.slice(2)] = next;
      i++;
    }
  }
  return { pos, opts };
}

const USAGE = `usage:
  network-log.mjs add --area A --project P --status S --title T --summary S [--public] [--link URL] [--by WHO] [--at YYYY-MM-DD] [--dry] [--force]
  network-log.mjs list [--days 7] [--area A] [--project P] [--public]
  network-log.mjs keys create --name NAME --scopes read,write[,team] [--public-only]
  network-log.mjs keys list
  network-log.mjs keys revoke --name NAME`;

async function main() {
  const { pos, opts } = parse(process.argv.slice(2));
  const [cmd, sub] = pos;
  if (!["add", "list", "keys"].includes(cmd)) {
    console.log(USAGE);
    process.exit(cmd ? 1 : 0);
  }
  initializeApp({ projectId: "amid-7592b" });
  const db = getFirestore();

  if (cmd === "list") {
    const days = Number(opts.days || 7);
    const rows = await listEntries(db, { days, area: opts.area, project: opts.project, publicOnly: opts.public === true });
    if (!rows.length) return console.log(`Nothing logged in the last ${days} days.`);
    for (const area of AREAS) {
      const of = rows.filter((r) => r.area === area);
      if (!of.length) continue;
      console.log(`\n${area.toUpperCase()}`);
      for (const r of of) {
        console.log(`  ${r.at.slice(0, 10)}  [${r.project} · ${r.status.replace("_", " ")}${r.public ? "" : " · team only"}]  ${r.title}`);
        console.log(`              ${r.summary}`);
      }
    }
    return;
  }

  if (cmd === "keys") {
    if (sub === "create") {
      const scopes = String(opts.scopes || "read").split(",").map((s) => s.trim()).filter(Boolean);
      const key = await createAgentKey(db, { name: String(opts.name || ""), scopes, publicOnly: opts["public-only"] === true });
      console.log(`Key for "${opts.name}" (${scopes.join(" + ")}${opts["public-only"] ? ", public entries only" : ""}). It is shown only now; store it as a secret:\n${key}`);
      return;
    }
    if (sub === "list") {
      const snap = await agentsCol(db).get();
      if (snap.empty) return console.log("No agent keys.");
      for (const d of snap.docs) {
        const v = d.data();
        const used = v.lastUsedAt ? v.lastUsedAt.toDate().toISOString().slice(0, 10) : "never";
        console.log(`  ${v.name.padEnd(20)} ${v.scopes.join("+").padEnd(10)} ${v.publicOnly ? "public only" : "all entries"}  ${v.revoked ? "REVOKED" : "active"}  last used ${used}  writes ${v.writes || 0}`);
      }
      return;
    }
    if (sub === "revoke") {
      const snap = await agentsCol(db).where("name", "==", String(opts.name || "")).where("revoked", "==", false).get();
      if (snap.empty) return console.log(`No active key named "${opts.name}".`);
      for (const d of snap.docs) await d.ref.update({ revoked: true, revokedAt: new Date() });
      return console.log(`Revoked "${opts.name}". Agents using it now get 401.`);
    }
    console.log(USAGE);
    process.exit(1);
  }

  const at = opts.at ? new Date(`${opts.at}T12:00:00Z`) : new Date();
  if (Number.isNaN(at.getTime())) throw new Error("--at must be YYYY-MM-DD");
  const entry = entryOf({ ...opts, public: opts.public === true }, opts.by);
  const bad = problems(entry);
  if (bad.length) {
    console.error(`Not logged:\n  - ${bad.join("\n  - ")}`);
    process.exit(1);
  }
  const dup = await duplicateOf(db, entry, at);
  if (dup && !opts.force) {
    console.error(`Not logged: "${entry.title}" is already in the log (${dup}). Use --force to add it again.`);
    process.exit(1);
  }
  if (opts.dry) return console.log("Dry run, not logged:", { ...entry, at: at.toISOString(), week: isoWeek(at) });
  const { id, week } = await addEntry(db, entry, at);
  console.log(`Logged ${id} · ${week} · ${entry.area}/${entry.project} · ${entry.status}${entry.public ? " · public" : " · team only"}: ${entry.title}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e.message || e);
    process.exit(1);
  },
);
