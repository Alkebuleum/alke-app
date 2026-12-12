#!/usr/bin/env node
// scripts/lifecycle-dry-run.mjs — who would get which Kedo email today
// (lifecycle.js). Read-only: sends nothing, writes nothing. Addresses are
// shown masked.
//
//   cd functions && node scripts/lifecycle-dry-run.mjs
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { sendLifecycleEmails } from "../lifecycle.js";

initializeApp({ projectId: "amid-7592b" });
const out = await sendLifecycleEmails(getFirestore(), "", { dryRun: true });
const { plan, ...counts } = out;
console.log(counts);
for (const p of plan) console.log(`  ${p.kind.padEnd(10)} ${p.id}  ${p.email}  "${p.subject}"`);
process.exit(0);
