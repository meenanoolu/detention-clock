import test from "node:test";
import assert from "node:assert/strict";
import { compute, applyEvent, disputeAnalysis, disputeLetter, rankLoads, normalizeTerms, validateTerms, carrierKey, usd } from "../src/engine.js";

const T = { freeMinutes: 120, ratePerHour: 80, incrementMinutes: 15, capUsd: 0, startRule: "later" };
const at = (s) => `2026-12-10T${s}:00Z`;
const load = (o = {}) => ({ id: "L1", appointmentAt: at("08:00"), arrivedAt: at("07:30"), events: [], ...o });

test("no arrival means PENDING and no money", () => {
  const r = compute({ appointmentAt: at("08:00") }, T, new Date(at("12:00")));
  assert.equal(r.state, "PENDING");
  assert.equal(r.amountCents, 0);
});

test("clock starts at appointment when carrier arrives early", () => {
  const r = compute(load(), T, new Date(at("09:00")));
  assert.equal(r.clockStart, "2026-12-10T08:00:00.000Z");
  assert.equal(r.elapsedMinutes, 60);
  assert.equal(r.state, "ON_CLOCK");
  assert.equal(r.minutesToDetention, 60);
});

test("arrival rule starts at arrival", () => {
  const r = compute(load(), { ...T, startRule: "arrival" }, new Date(at("09:00")));
  assert.equal(r.elapsedMinutes, 90);
});

test("late arrival starts at arrival", () => {
  const r = compute(load({ arrivedAt: at("09:00") }), T, new Date(at("09:30")));
  assert.equal(r.elapsedMinutes, 30);
});

test("FREE_TIME_ENDING inside warn window", () => {
  const r = compute(load(), T, new Date(at("09:40")));
  assert.equal(r.state, "FREE_TIME_ENDING");
  assert.equal(r.minutesToDetention, 20);
});

test("accrues in rounded-up increments", () => {
  const r = compute(load(), T, new Date(at("10:20"))); // elapsed 140, over 20 -> 30 billable
  assert.equal(r.state, "ACCRUING");
  assert.equal(r.billableMinutes, 30);
  assert.equal(r.amountCents, 4000);
  assert.equal(usd(r.amountCents), "$40.00");
});

test("exactly at free time is not billable", () => {
  const r = compute(load(), T, new Date(at("10:00")));
  assert.equal(r.billableMinutes, 0);
  assert.equal(r.amountCents, 0);
});

test("cap limits amount", () => {
  const r = compute(load(), { ...T, capUsd: 100 }, new Date(at("16:00")));
  assert.equal(r.amountCents, 10000);
  assert.equal(r.capped, true);
  assert.equal(r.burnPerHourCents, 0);
});

test("carrier delay is excluded and reduces amount", () => {
  let l = load();
  l = applyEvent(l, { type: "carrier_delay", at: at("09:00"), minutes: 45, note: "driver out of hours" });
  const r = compute(l, T, new Date(at("11:00"))); // gross 180 - 45 = 135, over 15
  assert.equal(r.excludedMinutes, 45);
  assert.equal(r.billableMinutes, 15);
});

test("departure closes the clock", () => {
  let l = applyEvent(load(), { type: "departed", at: at("11:00") });
  const r = compute(l, T, new Date(at("20:00")));
  assert.equal(r.state, "CLOSED");
  assert.equal(r.elapsedMinutes, 180);
  assert.equal(r.billableMinutes, 60);
});

test("events are idempotent and validated", () => {
  const a = applyEvent(load({ arrivedAt: undefined }), { type: "gate_in", at: at("07:30") });
  const b = applyEvent(a, { type: "gate_in", at: at("07:30") });
  assert.equal(b.duplicate, true);
  assert.equal(b.events.length, 1);
  assert.throws(() => applyEvent(load(), { type: "nope" }));
  assert.throws(() => applyEvent(load(), { type: "departed", at: at("06:00") }));
  assert.throws(() => applyEvent(load(), { type: "carrier_delay", minutes: 0 }));
  assert.throws(() => applyEvent(load(), { type: "gate_in", at: "garbage" }));
});

test("earliest gate_in wins", () => {
  const a = applyEvent({ id: "x", events: [] }, { type: "gate_in", at: at("08:00") });
  const b = applyEvent(a, { type: "gate_in", at: at("07:00") });
  assert.equal(b.arrivedAt, "2026-12-10T07:00:00.000Z");
});

test("dispute: overbilled invoice is flagged with reasons", () => {
  const l = load({ departedAt: at("10:30") }); // clock 08:00, elapsed 150, billable 30 => $40
  const a = disputeAnalysis(l, T, { amountUsd: 200, billedMinutes: 150 });
  assert.equal(a.verdict, "PARTIAL");
  assert.equal(a.computedCents, 4000);
  assert.equal(a.overbilledCents, 16000);
  assert.ok(a.findings.some((f) => /before the appointment/.test(f)));
});

test("dispute: no detention owed is REJECT, fair invoice is ACCEPT", () => {
  const l = load({ departedAt: at("09:00") });
  assert.equal(disputeAnalysis(l, T, { amountUsd: 75, billedMinutes: 60 }).verdict, "REJECT");
  const l2 = load({ departedAt: at("10:30") });
  assert.equal(disputeAnalysis(l2, T, { amountUsd: 40, billedMinutes: 30 }).verdict, "ACCEPT");
});

test("dispute letter contains timeline and amounts", () => {
  const l = applyEvent(load({ carrier: "Acme Freight", reference: "PO-9" }), { type: "departed", at: at("10:30") });
  const { letter } = disputeLetter(l, T, { amountUsd: 200, billedMinutes: 150 });
  assert.match(letter, /PO-9/);
  assert.match(letter, /\$160\.00/);
  assert.match(letter, /Evidence timeline/);
});

test("rankLoads puts accruing money first", () => {
  const mk = (id, now) => ({ id, result: compute(load(), T, new Date(at(now))) });
  const r = rankLoads([mk("a", "08:30"), mk("b", "11:00"), mk("c", "10:20")]);
  assert.deepEqual(r.map((x) => x.id), ["b", "c", "a"]);
});

test("normalizeTerms falls back on bad input", () => {
  const t = normalizeTerms({ freeMinutes: "abc", ratePerHour: -5, incrementMinutes: 0, startRule: "x" });
  assert.equal(t.freeMinutes, 120);
  assert.equal(t.ratePerHour, 75);
  assert.equal(t.incrementMinutes, 15);
  assert.equal(t.startRule, "later");
});

test("carrierKey normalises names", () => {
  assert.equal(carrierKey("  Red-Line  Freight! "), "red-line-freight");
  assert.equal(carrierKey(""), "_default");
  assert.equal(carrierKey(undefined), "_default");
  assert.equal(carrierKey("Default"), "_default");
  assert.equal(carrierKey("_default"), "_default");
});

test("validateTerms accepts good input and defaults cap", () => {
  const t = validateTerms({ freeMinutes: "90", ratePerHour: "65.5", incrementMinutes: "30" });
  assert.deepEqual(t, { freeMinutes: 90, ratePerHour: 65.5, incrementMinutes: 30, capUsd: 0, startRule: "later" });
  assert.throws(() => validateTerms({ freeMinutes: 90, ratePerHour: 60 }), /increment/);
});
