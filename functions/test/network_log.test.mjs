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
  assert.deepEqual(bad("Members got 5,000 ALKE"), []); // team only
  assert.ok(bad("Great for the price").length);
  assert.ok(bad("A new listing soon").length);
  // Not amounts: years and counts before the network's names, names starting with "Mah".
  for (const ok of ["Ambassadors met in 2026 Alke Network style", "3 Alkebuleum meetups in Accra", "Talk with 10 Mahama University students", "Held 2 ALKE Network sessions", "Version 1.0.6 is live"]) {
    assert.deepEqual(bad(ok), [], ok);
  }
  const pub = (summary) => problems(entryOf({ ...good, summary, public: true }));
  for (const c of ["Paid 500 ALKE to winners", "2k MAH in the pool", "100 USDC bridged", "5 cALKE each"]) {
    assert.deepEqual(bad(c), [], c); // team only: fine
    assert.ok(pub(c).some((p) => p.startsWith("no coin amounts")), c);
  }
  assert.match(pub("Paid 500 ALKE to winners")[0], /"500 ALKE"/);
  // Money: fine team only (budgets, cash on hand), refused when public.
  for (const m of ["Cash on hand at year end: $450.00", "Budget of 1,200 cedis for the meetup", "Spent 300 USD on the venue"]) {
    assert.deepEqual(bad(m), [], m);
    assert.ok(problems(entryOf({ ...good, summary: m, public: true })).some((p) => p.startsWith("no money amounts")), m);
  }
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
  assert.equal((await handleNetworkLog(db, req("DELETE", "nlk_reader"))).status, 403);
  assert.equal((await handleNetworkLog(db, req("PUT", "nlk_reader"))).status, 405);
});

// A Firestore stand-in with agent keys and network_log entries (for the team key's writes).
function teamDb(agents, log = {}) {
  let n = 0;
  const snap = (store, id) => ({ id, exists: id in store, data: () => store[id], get: (k) => store[id]?.[k] });
  const docOf = (store, id) => ({
    get: async () => snap(store, id),
    update: async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (v && typeof v === "object" && v.constructor?.name === "DeleteTransform") delete store[id][k];
        else store[id][k] = v;
      }
    },
    delete: async () => void delete store[id],
  });
  const agentsC = { doc: (id) => docOf(agents, id) };
  const logC = {
    doc: (id) => docOf(log, id),
    add: async (v) => {
      const id = `e${++n}`;
      log[id] = v;
      return { id };
    },
    where: () => ({ get: async () => ({ docs: Object.keys(log).map((id) => snap(log, id)) }) }),
  };
  return {
    log,
    collection: (name) => (name === "network_log" ? logC : { doc: () => ({ collection: () => agentsC }) }),
    runTransaction: async (fn) => fn({ get: (ref) => ref.get(), update: (ref, u) => ref.update(u) }),
  };
}

test("team key: logs for a person, changes and removes only its team's entries, sets public on any", async () => {
  const db = teamDb(
    {
      [hashKey("nlk_kedo")]: { name: "kedo", scopes: ["read", "write", "team"], revoked: false },
      [hashKey("nlk_writer")]: { name: "nuru", scopes: ["read", "write"], revoked: false },
    },
    { code1: { ...good, by: "ai:nuru", public: false, at: { toMillis: () => Date.now() } } },
  );
  const add = await handleNetworkLog(db, req("POST", "nlk_kedo", { body: { ...good, area: "community", title: "Ambassadors met in Accra", kind: "ambassadors", person: "uid_1", byName: "Ama Lead" } }));
  assert.equal(add.status, 201);
  const e = db.log[add.body.id];
  assert.equal(e.by, "team:kedo:uid_1");
  assert.equal(e.byName, "Ama Lead");
  assert.equal(e.kind, "ambassadors");

  // A plain writer can't pass a person or change entries.
  const plain = await handleNetworkLog(db, req("POST", "nlk_writer", { body: { ...good, title: "Other", person: "x", byName: "X" } }));
  assert.equal(db.log[plain.body.id].by, "agent:nuru");
  assert.equal(db.log[plain.body.id].byName, undefined);
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_writer", { query: { id: add.body.id }, body: { public: true } }))).status, 403);

  // Edit own team entry; bad words refused; kind cleared.
  const id = add.body.id;
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_kedo", { query: { id }, body: { summary: "Ten ambassadors met.", kind: "" } }))).status, 200);
  assert.equal(db.log[id].summary, "Ten ambassadors met.");
  assert.equal(db.log[id].kind, undefined);
  assert.equal(db.log[id].byName, "Ama Lead");
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_kedo", { query: { id }, body: { summary: "Good for the price" } }))).status, 400);

  // Money in a team-only entry is fine; making it public is refused.
  const cash = await handleNetworkLog(db, req("POST", "nlk_kedo", { body: { ...good, area: "foundation", title: "Year-end cash report", summary: "Cash on hand: $450.00.", person: "uid_2", byName: "Ed" } }));
  assert.equal(cash.status, 201);
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_kedo", { query: { id: cash.body.id }, body: { public: true } }))).status, 400);
  assert.equal(db.log[cash.body.id].public, false);
  assert.equal((await handleNetworkLog(db, req("POST", "nlk_kedo", { body: { ...good, title: "Public cash", summary: "Cash on hand: $450.00.", public: true, person: "uid_2" } }))).status, 400);

  // Public on a code entry: yes. Editing or removing it: no.
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_kedo", { query: { id: "code1" }, body: { public: true } }))).status, 200);
  assert.equal(db.log.code1.public, true);
  assert.equal((await handleNetworkLog(db, req("PATCH", "nlk_kedo", { query: { id: "code1" }, body: { title: "Changed" } }))).status, 403);
  assert.equal((await handleNetworkLog(db, req("DELETE", "nlk_kedo", { query: { id: "code1" } }))).status, 403);
  assert.equal((await handleNetworkLog(db, req("DELETE", "nlk_kedo", { query: { id: "nope" } }))).status, 404);
  assert.equal((await handleNetworkLog(db, req("DELETE", "nlk_kedo", { query: { id } }))).status, 200);
  assert.equal(db.log[id], undefined);
});
