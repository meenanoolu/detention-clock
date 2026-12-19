import test from "node:test";
import assert from "node:assert/strict";
import { makeCore, shouldNotify, UserError } from "../src/core.js";
import { carrierKey } from "../src/engine.js";

function setup(nowIso = "2026-12-10T10:20:00Z") {
  const loads = new Map();
  const terms = new Map([["_default", { freeMinutes: 120, ratePerHour: 80, incrementMinutes: 15 }]]);
  const comments = [];
  const labels = [];
  const cfg = new Map();
  const store = {
    getLoad: async (id) => loads.get(id) || null,
    saveLoad: async (l) => (loads.set(l.id, l), l),
    listLoads: async () => [...loads.values()],
    getTerms: async (c) => terms.get(carrierKey(c)) || terms.get("_default"),
    saveTerms: async (c, t) => (terms.set(carrierKey(c), t), t),
    listTerms: async () => [...terms.values()],
    deleteLoad: async (id) => void loads.delete(id),
    getConfig: async (k) => cfg.get(k),
    setConfig: async (k, v) => void cfg.set(k, v),
  };
  const jira = {
    issueInfo: async () => ({ id: "10001" }),
    comment: async (k, t) => (comments.push([k, t]), true),
    label: async (k, l, on) => (labels.push([k, l, on]), true),
  };
  const twg = async () => ({ goals: [{ name: "Cut detention 30%" }], discussedBy: [{ name: "Dana", comments: 3 }], notes: [] });
  const core = makeCore({ store, jira, twg, now: () => new Date(nowIso) });
  return { core, loads, comments, labels };
}

test("shouldNotify escalates only", () => {
  assert.equal(shouldNotify(undefined, "FREE_TIME_ENDING"), true);
  assert.equal(shouldNotify("FREE_TIME_ENDING", "FREE_TIME_ENDING"), false);
  assert.equal(shouldNotify("FREE_TIME_ENDING", "ACCRUING"), true);
  assert.equal(shouldNotify("ACCRUING", "ACCRUING"), false);
  assert.equal(shouldNotify(undefined, "ON_CLOCK"), false);
});

test("untracked load gives a helpful user error", async () => {
  const { core } = setup();
  await assert.rejects(() => core.exposure("LOG-1"), UserError);
  await assert.rejects(() => core.exposure(""), /key/);
});

test("create, log events, exposure with Teamwork Graph context", async () => {
  const { core, comments } = setup();
  await core.createLoad("log-1", { reference: "PO-1", carrier: "Acme", appointmentAt: "2026-12-10T08:00:00Z" });
  const r = await core.logEvent("LOG-1", { type: "gate_in", at: "2026-12-10T07:30:00Z" }, "dana");
  assert.equal(r.state, "ACCRUING");
  assert.equal(r.exposure, "$40.00");
  assert.equal(r.context.goals[0].name, "Cut detention 30%");
  assert.equal(comments.length, 1);
  assert.match(comments[0][1], /gate in/);
});

test("duplicate gate event does not comment twice", async () => {
  const { core, comments } = setup();
  await core.createLoad("LOG-2", { appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-2", { type: "gate_in", at: "2026-12-10T07:30:00Z" });
  const r = await core.logEvent("LOG-2", { type: "gate_in", at: "2026-12-10T07:30:00Z" });
  assert.equal(r.duplicate, true);
  assert.equal(comments.length, 1);
});

test("scan notifies once per severity and labels", async () => {
  const { core, comments, labels } = setup();
  await core.createLoad("LOG-3", { appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-3", { type: "gate_in", at: "2026-12-10T07:30:00Z" });
  comments.length = 0;
  const a = await core.scan();
  assert.equal(a.notified, 1);
  const b = await core.scan();
  assert.equal(b.notified, 0);
  assert.equal(comments.length, 1);
  assert.match(comments[0][1], /accruing/);
  assert.deepEqual(labels.at(-1), ["LOG-3", "detention-risk", true]);
});

test("departure clears the risk label", async () => {
  const { core, labels } = setup();
  await core.createLoad("LOG-4", { appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-4", { type: "gate_in", at: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-4", { type: "departed", at: "2026-12-10T09:00:00Z" });
  assert.deepEqual(labels.at(-1), ["LOG-4", "detention-risk", false]);
});

test("listAtRisk ranks and totals", async () => {
  const { core } = setup();
  await core.seedDemo();
  const r = await core.listAtRisk();
  assert.equal(r.loads[0].state, "ACCRUING");
  assert.ok(r.totalExposureCents > 0);
  assert.ok(!r.loads.some((l) => l.state === "CLOSED"));
});

test("demo loads never touch Jira", async () => {
  const { core, comments, labels } = setup();
  await core.seedDemo();
  await core.scan();
  await core.logEvent("DEMO-3", { type: "carrier_delay", minutes: 10, note: "driver late to dock" });
  assert.equal(comments.length, 0);
  assert.equal(labels.length, 0);
});

test("draftDispute validates and produces a letter", async () => {
  const { core } = setup();
  await core.seedDemo();
  await assert.rejects(() => core.draftDispute("DEMO-4", { amountUsd: "x" }), UserError);
  const d = await core.draftDispute("DEMO-4", { amountUsd: 400, billedMinutes: 300 });
  assert.equal(d.verdict, "PARTIAL");
  assert.match(d.letter, /Evidence timeline/);
});

test("ingest by reference and rejects unknown", async () => {
  const { core } = setup();
  await core.seedDemo();
  const r = await core.ingest({ reference: "po-48390", type: "dock_in", at: "2026-12-10T10:00:00Z", source: "yard" });
  assert.equal(r.issueKey, "DEMO-3");
  await assert.rejects(() => core.ingest({ reference: "nope", type: "gate_in" }), /unknown load/);
  await assert.rejects(() => core.ingest({ type: "gate_in" }), /required/);
});

test("per-carrier terms override the default", async () => {
  const { core } = setup("2026-12-10T10:20:00Z");
  await core.saveTerms("Strict Freight", { freeMinutes: 60, ratePerHour: 120, incrementMinutes: 30, capUsd: 0, startRule: "arrival" });
  await core.createLoad("LOG-7", { carrier: "strict freight", appointmentAt: "2026-12-10T08:00:00Z" });
  await core.createLoad("LOG-8", { carrier: "Other Co", appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-7", { type: "gate_in", at: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-8", { type: "gate_in", at: "2026-12-10T08:00:00Z" });
  const strict = await core.exposure("LOG-7"); // 140 elapsed, 80 over -> 90 billable -> $180
  const other = await core.exposure("LOG-8"); // default 120 free, 20 over -> 30 billable -> $40
  assert.equal(strict.exposure, "$180.00");
  assert.equal(other.exposure, "$40.00");
});

test("saveTerms rejects bad input with plain messages", async () => {
  const { core } = setup();
  const good = { freeMinutes: 90, ratePerHour: 60, incrementMinutes: 15, capUsd: 0, startRule: "later" };
  await assert.rejects(() => core.saveTerms("X", { ...good, freeMinutes: "abc" }), /Free minutes/);
  await assert.rejects(() => core.saveTerms("X", { ...good, ratePerHour: -1 }), /Rate per hour/);
  await assert.rejects(() => core.saveTerms("X", { ...good, incrementMinutes: 0 }), /increment/);
  await assert.rejects(() => core.saveTerms("X", { ...good, startRule: "never" }), /Clock start/);
  const ok = await core.saveTerms("", good);
  assert.equal(ok.carrier, "Default");
  await core.saveTerms("Acme", good);
  assert.equal((await core.listTerms()).length, 2); // default is replaced in place, Acme is added
});

test("dispute lifecycle feeds the recovered ledger", async () => {
  const { core, comments } = setup();
  await core.createLoad("LOG-9", { carrier: "Acme", appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-9", { type: "gate_in", at: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-9", { type: "departed", at: "2026-12-10T10:30:00Z" }); // $40 supported
  await assert.rejects(() => core.recordDisputeOutcome("LOG-9", { settledAmountUsd: 40 }), /no open dispute/);
  const d = await core.draftDispute("LOG-9", { amountUsd: 200, billedMinutes: 150 });
  assert.equal(d.overbilled, "$160.00");
  let b = await core.listAtRisk();
  assert.equal(b.openDisputeCount, 1);
  assert.equal(b.openDisputeTotal, "$160.00");
  await assert.rejects(() => core.recordDisputeOutcome("LOG-9", { settledAmountUsd: "" }), /final amount/);
  await assert.rejects(() => core.recordDisputeOutcome("LOG-9", { settledAmountUsd: 500 }), /cannot exceed/);
  const r = await core.recordDisputeOutcome("LOG-9", { settledAmountUsd: 40 });
  assert.equal(r.recovered, "$160.00");
  assert.match(comments.at(-1)[1], /recovered \$160\.00/);
  b = await core.listAtRisk();
  assert.equal(b.openDisputeCount, 0);
  assert.equal(b.recoveredTotal, "$160.00");
  // a resolved dispute is not reopened by a later draft
  await core.draftDispute("LOG-9", { amountUsd: 300, billedMinutes: 200 });
  assert.equal((await core.listAtRisk()).recoveredTotal, "$160.00");
  assert.equal((await core.listAtRisk()).openDisputeCount, 0);
});

test("a fair invoice opens no dispute", async () => {
  const { core } = setup();
  await core.createLoad("LOG-10", { appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-10", { type: "gate_in", at: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-10", { type: "departed", at: "2026-12-10T10:30:00Z" });
  const d = await core.draftDispute("LOG-10", { amountUsd: 40, billedMinutes: 30 });
  assert.equal(d.verdict, "ACCEPT");
  assert.equal((await core.listAtRisk()).openDisputeCount, 0);
});

test("demo ledger shows an open and a recovered dispute", async () => {
  const { core } = setup();
  await core.seedDemo();
  const b = await core.listAtRisk();
  assert.equal(b.recoveredTotal, "$150.00");
  assert.equal(b.openDisputeTotal, "$165.00");
});

test("default terms saved from the UI are actually applied", async () => {
  const { core } = setup("2026-12-10T10:20:00Z");
  await core.saveTerms("", { freeMinutes: 30, ratePerHour: 60, incrementMinutes: 15, capUsd: 0, startRule: "arrival" });
  await core.createLoad("LOG-11", { carrier: "Unlisted Carrier", appointmentAt: "2026-12-10T08:00:00Z" });
  await core.logEvent("LOG-11", { type: "gate_in", at: "2026-12-10T08:00:00Z" }); // 140 elapsed, 110 over -> 120 -> $120
  assert.equal((await core.exposure("LOG-11")).exposure, "$120.00");
});

test("ensureDemo seeds once, clearDemo removes only demo loads and never reseeds", async () => {
  const { core, loads } = setup();
  assert.equal((await core.ensureDemo()).seeded, 5);
  assert.equal((await core.ensureDemo()).seeded, false);
  await core.createLoad("log-9", { reference: "PO-9", carrier: "Acme", appointmentAt: "2026-12-10T08:00:00Z" });
  assert.equal((await core.listAtRisk()).hasDemo, true);
  assert.equal((await core.clearDemo()).cleared, 5);
  assert.deepEqual([...loads.keys()], ["LOG-9"]);
  assert.equal((await core.listAtRisk()).hasDemo, false);
  assert.equal((await core.ensureDemo()).seeded, false);
  assert.equal(loads.size, 1);
});

test("ensureDemo does not seed over real loads", async () => {
  const { core, loads } = setup();
  await core.createLoad("log-1", { reference: "PO-1", carrier: "Acme", appointmentAt: "2026-12-10T08:00:00Z" });
  assert.equal((await core.ensureDemo()).seeded, false);
  assert.equal(loads.size, 1);
});

test("demo loads stop ageing after six hours", async () => {
  const a = setup("2026-12-10T10:00:00Z");
  await a.core.seedDemo();
  const early = (await a.core.listAtRisk()).totalExposureCents;
  const b = { loads: a.loads };
  const cStore = setup("2027-01-20T10:00:00Z");
  for (const l of a.loads.values()) cStore.loads.set(l.id, l);
  const late = (await cStore.core.listAtRisk()).totalExposureCents;
  const sixH = setup("2026-12-10T16:00:00Z");
  for (const l of a.loads.values()) sixH.loads.set(l.id, l);
  assert.equal(late, (await sixH.core.listAtRisk()).totalExposureCents);
  assert.ok(late >= early);
});
