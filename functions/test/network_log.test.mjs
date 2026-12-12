// Pure tests for the activity log's rules and the endpoint's key checks (no emulator).
import { test } from "node:test";
import assert from "node:assert/strict";
import { entryOf, handleNetworkLog, hashKey, isoWeek, problems } from "../network_log.js";

const good = { area: "dev", project: "nuru", status: "live", title: "Meeting invites can be shared again", summary: "Members can re-share a meeting invite." };

test("entry rules: refuses personal data, amounts and market talk; allows plain milestones", () => {
  assert.deepEqual(problems(entryOf(good)), []);
  assert.deepEqual(problems(entryOf({ ...good, summary: "Welcome back when they return." })), []);
  const bad = (summary) => problems(entryOf({ ...good, summary }));
  assert.ok(bad("Ask ama@example.com").length);
  assert.ok(bad("Sent to 0x2AA5f4742a87D0A5Dc4053fE29871d82A065584F").length);
  assert.ok(bad("Members got 5,000 ALKE").length);
  assert.ok(bad("Great for the price").length);
  assert.ok(bad("A new listing soon").length);
  assert.ok(problems(entryOf({ ...good, area: "marketing" })).length);
  assert.ok(problems(entryOf({ ...good, link: "http://x.y" })).length);
  assert.equal(entryOf(good, "agent:kedo").by, "agent:kedo");
});

test("isoWeek", () => {
  assert.equal(isoWeek(new Date("2026-12-12T12:00:00Z")), "2026-W50");
  assert.equal(isoWeek(new Date("2027-01-01T12:00:00Z")), "2026-W53");
  assert.equal(isoWeek(new Date("2027-01-04T12:00:00Z")), "2027-W01");
});

// A Firestore stand-in holding only agent keys.
function fakeDb(agents) {
  const doc = (id) => ({
    get: async () => ({ exists: id in agents, data: () => agents[id], get: (k) => agents[id]?.[k] }),
    update: async () => {},
  });
  return { collection: () => ({ doc: () => ({ collection: () => ({ doc }) }) }) };
}
const req = (method, key, extra = {}) => ({ method, headers: key ? { authorization: `Bearer ${key}` } : {}, query: {}, body: {}, ...extra });

test("endpoint: no key, unknown, revoked and wrong-scope keys are refused", async () => {
  const db = fakeDb({
    [hashKey("nlk_reader")]: { name: "puvv", scopes: ["read"], revoked: false },
    [hashKey("nlk_old")]: { name: "old", scopes: ["read", "write"], revoked: true },
  });
  assert.equal((await handleNetworkLog(db, req("GET"))).status, 401);
  assert.equal((await handleNetworkLog(db, req("GET", "nlk_nope"))).status, 401);
  assert.equal((await handleNetworkLog(db, req("GET", "nlk_old"))).status, 401);
  assert.equal((await handleNetworkLog(db, req("POST", "nlk_reader", { body: good }))).status, 403);
  assert.equal((await handleNetworkLog(db, req("DELETE", "nlk_reader"))).status, 405);
});
