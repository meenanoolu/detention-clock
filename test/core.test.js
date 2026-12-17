import test from "node:test";
import assert from "node:assert/strict";
import { makeCore, shouldNotify, UserError } from "../src/core.js";

function setup(nowIso = "2026-12-10T10:20:00Z") {
  const loads = new Map();
  const terms = new Map([["_default", { freeMinutes: 120, ratePerHour: 80, incrementMinutes: 15 }]]);
  const comments = [];
  const labels = [];
  const store = {
    getLoad: async (id) => loads.get(id) || null,
    saveLoad: async (l) => (loads.set(l.id, l), l),
    listLoads: async () => [...loads.values()],
    getTerms: async (c) => terms.get(c) || terms.get("_default"),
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
