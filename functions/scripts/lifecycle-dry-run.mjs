#!/usr/bin/env node
// scripts/lifecycle-dry-run.mjs — who would get which Kedo email today
// (lifecycle.js). Read-only: sends nothing, writes nothing. Addresses are
// shown masked.
//
//   cd functions && node scripts/lifecycle-dry-run.mjs [--update] [--at YYYY-MM-DD]
//   --update: include the monthly network update whatever the day; --at: as if on that day (09:00 UTC)
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { sendLifecycleEmails } from "../lifecycle.js";

initializeApp({ projectId: "amid-7592b" });
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const at = arg("--at");
const now = at ? Date.parse(`${at}T09:00:00Z`) : Date.now();
const out = await sendLifecycleEmails(getFirestore(), "", { dryRun: true, now, forceUpdate: process.argv.includes("--update") });
const { plan, ...counts } = out;
console.log(counts);
for (const p of plan) console.log(`  ${p.kind.padEnd(10)} ${p.id}  ${p.email}  "${p.subject}"`);
process.exit(0);
