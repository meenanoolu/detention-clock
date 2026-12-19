// Detention Clock application logic. Dependencies are injected so every path is testable without Forge.
import { compute, applyEvent, disputeLetter, rankLoads, normalizeTerms, validateTerms, usd, hm, DEFAULT_TERMS } from "./engine.js";

export const RISK_LABEL = "detention-risk";
const SEVERITY = { PENDING: 0, ON_CLOCK: 0, FREE_TIME_ENDING: 1, ACCRUING: 2, CLOSED: 0 };

// Notify only when a load gets worse than what we already told people about.
export const shouldNotify = (prevNotified, state) => (SEVERITY[state] || 0) > (SEVERITY[prevNotified] || 0);

const summarize = (load, r) => ({
  issueKey: load.id,
  reference: load.reference || "",
  carrier: load.carrier || "",
  state: r.state,
  clockStart: r.clockStart || null,
  elapsed: r.state === "PENDING" ? "-" : hm(r.elapsedMinutes),
  elapsedMinutes: r.elapsedMinutes,
  minutesToDetention: r.minutesToDetention,
  billableMinutes: r.billableMinutes,
  exposure: usd(r.amountCents),
  exposureCents: r.amountCents,
  burnPerHour: r.burnPerHourCents ? usd(r.burnPerHourCents) : null,
  capped: !!r.capped,
});

// Demo loads stop ageing a few hours after they were seeded, so a judge opening the app days later
// still sees believable numbers instead of thousands of dollars of runaway detention.
const DEMO_WINDOW_MS = 6 * 60 * 60 * 1000;

export function makeCore({ store, jira, twg, now = () => new Date() }) {
  const clockNow = (l) => {
    const n = now();
    if (!l.demo || !l.seededAt) return n;
    return new Date(Math.min(n.getTime(), Date.parse(l.seededAt) + DEMO_WINDOW_MS));
  };
  const termsFor = async (load) => normalizeTerms((await store.getTerms(load.carrier)) || DEFAULT_TERMS);
  const real = (load) => !load.demo;

  async function mustLoad(issueKey) {
    const key = String(issueKey || "").trim().toUpperCase();
    if (!key) throw new UserError("Provide a Jira work item key, for example LOG-12.");
    const load = await store.getLoad(key);
    if (!load) throw new UserError(`${key} is not tracked yet. Create the load from the Detention Clock panel on that work item first.`);
    return load;
  }

  async function createLoad(issueKey, f = {}) {
    const key = String(issueKey || "").trim().toUpperCase();
    if (!key) throw new UserError("Open the panel on a Jira work item to create a load.");
    const existing = await store.getLoad(key);
    const load = {
      ...(existing || { events: [], excluded: [] }),
      id: key,
      reference: f.reference ?? existing?.reference ?? "",
      carrier: f.carrier ?? existing?.carrier ?? "",
      appointmentAt: f.appointmentAt ? iso(f.appointmentAt) : existing?.appointmentAt || null,
      createdAt: existing?.createdAt || now().toISOString(),
    };
    await store.saveLoad(load);
    return load;
  }

  async function exposure(issueKey) {
    const load = await mustLoad(issueKey);
    const terms = await termsFor(load);
    const r = compute(load, terms, clockNow(load));
    const out = { ...summarize(load, r), terms, events: load.events || [] };
    if (real(load) && twg) {
      const info = await jira.issueInfo(load.id).catch(() => null);
      if (info) out.context = await twg(info.id).catch((e) => ({ goals: [], discussedBy: [], notes: [String(e?.message || e)] }));
    }
    return out;
  }

  async function logEvent(issueKey, ev, actor = "") {
    let load = await mustLoad(issueKey);
    const before = compute(load, await termsFor(load), clockNow(load));
    let next;
    try {
      next = applyEvent(load, { ...ev, source: ev.source || (actor ? `user:${actor}` : "api") });
    } catch (e) {
      throw new UserError(e.message);
    }
    if (next.duplicate) return { ...(await exposure(issueKey)), duplicate: true };
    await store.saveLoad(next);
    const r = compute(next, await termsFor(next), clockNow(next));
    if (real(next)) {
      const line = `Detention Clock: ${ev.type.replace("_", " ")} at ${next.events.at(-1).at}${ev.note ? ` (${ev.note})` : ""}. State ${before.state} to ${r.state}. Exposure ${usd(r.amountCents)}.`;
      await jira.comment(next.id, line).catch(() => {});
      if (r.state === "CLOSED" || r.amountCents === 0) await jira.label(next.id, RISK_LABEL, false).catch(() => {});
    }
    return exposure(issueKey);
  }

  async function listAtRisk({ includeAll = false } = {}) {
    const loads = await store.listLoads();
    const items = [];
    for (const l of loads) items.push({ load: l, result: compute(l, await termsFor(l), clockNow(l)) });
    const shown = includeAll ? items : items.filter((i) => ["ACCRUING", "FREE_TIME_ENDING", "ON_CLOCK"].includes(i.result.state));
    const ranked = rankLoads(shown);
    const accruing = items.filter((i) => i.result.state === "ACCRUING");
    const disputes = loads.map((l) => l.dispute).filter(Boolean);
    const open = disputes.filter((d) => d.status === "OPEN");
    const resolved = disputes.filter((d) => d.status === "RESOLVED");
    const sum = (a, k) => a.reduce((t, d) => t + (d[k] || 0), 0);
    return {
      hasDemo: loads.some((l) => l.demo),
      openDisputeCount: open.length,
      openDisputeCents: sum(open, "overbilledCents"),
      openDisputeTotal: usd(sum(open, "overbilledCents")),
      resolvedDisputeCount: resolved.length,
      recoveredCents: sum(resolved, "recoveredCents"),
      recoveredTotal: usd(sum(resolved, "recoveredCents")),
      totalExposure: usd(accruing.reduce((s, i) => s + i.result.amountCents, 0)),
      totalExposureCents: accruing.reduce((s, i) => s + i.result.amountCents, 0),
      accruingCount: accruing.length,
      endingCount: items.filter((i) => i.result.state === "FREE_TIME_ENDING").length,
      loads: ranked.map((i) => summarize(i.load, i.result)),
    };
  }

  async function draftDispute(issueKey, invoice) {
    const load = await mustLoad(issueKey);
    const amountUsd = Number(invoice?.amountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd < 0) throw new UserError("Provide the invoiced detention amount in dollars, for example 225.");
    const billedMinutes = Number(invoice?.billedMinutes) || 0;
    const { letter, analysis } = disputeLetter(load, await termsFor(load), { amountUsd, billedMinutes }, clockNow(load));
    // Remember the dispute so the ledger can track it to recovery. A resolved dispute is never reopened.
    if (analysis.overbilledCents > 0 && load.dispute?.status !== "RESOLVED") {
      await store.saveLoad({
        ...load,
        dispute: {
          status: "OPEN",
          invoicedCents: analysis.invoicedCents,
          supportedCents: analysis.computedCents,
          overbilledCents: analysis.overbilledCents,
          openedAt: load.dispute?.openedAt || now().toISOString(),
        },
      });
    }
    return {
      issueKey: load.id,
      verdict: analysis.verdict,
      computed: usd(analysis.computedCents),
      invoiced: usd(analysis.invoicedCents),
      overbilled: usd(analysis.overbilledCents),
      findings: analysis.findings,
      letter,
    };
  }

  async function recordDisputeOutcome(issueKey, o = {}) {
    const load = await mustLoad(issueKey);
    if (load.dispute?.status !== "OPEN") throw new UserError(`${load.id} has no open dispute. Draft a dispute for it first.`);
    const settled = Number(o.settledAmountUsd);
    if (o.settledAmountUsd === "" || o.settledAmountUsd == null || !Number.isFinite(settled) || settled < 0) {
      throw new UserError("Provide the final amount the carrier agreed to, in dollars. Use 0 if the invoice was withdrawn.");
    }
    const settledCents = Math.round(settled * 100);
    const d = load.dispute;
    if (settledCents > d.invoicedCents) throw new UserError(`The settled amount cannot exceed the invoiced ${usd(d.invoicedCents)}.`);
    const recoveredCents = d.invoicedCents - settledCents;
    const dispute = { ...d, status: "RESOLVED", settledCents, recoveredCents, resolvedAt: now().toISOString() };
    await store.saveLoad({ ...load, dispute });
    if (real(load)) {
      await jira.comment(load.id, `Detention Clock: dispute resolved. Invoiced ${usd(d.invoicedCents)}, settled ${usd(settledCents)}, recovered ${usd(recoveredCents)}.`).catch(() => {});
    }
    return { issueKey: load.id, invoiced: usd(d.invoicedCents), settled: usd(settledCents), recovered: usd(recoveredCents), recoveredCents };
  }

  async function saveTerms(carrier, input) {
    let terms;
    try {
      terms = validateTerms(input);
    } catch (e) {
      throw new UserError(e.message);
    }
    const name = String(carrier || "").trim() || "_default";
    await store.saveTerms(name, { ...terms, carrier: name === "_default" ? "Default" : name });
    return { ok: true, carrier: name === "_default" ? "Default" : name };
  }

  async function listTerms() {
    return store.listTerms();
  }

  // Scheduled scan: warn once per severity step, label risky work items.
  async function scan() {
    const loads = await store.listLoads();
    let notified = 0;
    for (const l of loads) {
      if (l.departedAt) continue;
      const r = compute(l, await termsFor(l), clockNow(l));
      if (!shouldNotify(l.notified, r.state)) continue;
      if (real(l)) {
        const msg =
          r.state === "ACCRUING"
            ? `Detention Clock: detention is accruing. ${hm(r.elapsedMinutes)} on the clock, ${r.billableMinutes} billable min, exposure ${usd(r.amountCents)} and rising ${usd(r.terms.ratePerHour * 100)}/hr. Log a carrier delay if any of this is the carrier's fault, and escalate to the dock.`
            : `Detention Clock: free time ends in ${r.minutesToDetention} min (${hm(r.elapsedMinutes)} elapsed of ${r.terms.freeMinutes} free min). Move this load or detention starts at ${usd(r.terms.ratePerHour * 100)}/hr.`;
        await jira.comment(l.id, msg).catch(() => {});
        await jira.label(l.id, RISK_LABEL, true).catch(() => {});
      }
      await store.saveLoad({ ...l, notified: r.state });
      notified++;
    }
    return { scanned: loads.length, notified };
  }

  async function seedDemo() {
    const t = now().getTime();
    const ago = (m) => new Date(t - m * 60000).toISOString();
    const rows = [
      { id: "DEMO-1", reference: "PO-48213", carrier: "Redline Freight", appointmentAt: ago(250), arrivedAt: ago(270), events: [{ type: "gate_in", at: ago(270), source: "yard-system", note: "Gate 4" }] },
      { id: "DEMO-2", reference: "PO-48307", carrier: "Northstar Carriers", appointmentAt: ago(105), arrivedAt: ago(100), events: [{ type: "gate_in", at: ago(100), source: "yard-system", note: "Gate 2" }] },
      { id: "DEMO-3", reference: "PO-48390", carrier: "Blue Mesa Logistics", appointmentAt: ago(30), arrivedAt: ago(35), events: [{ type: "gate_in", at: ago(35), source: "yard-system" }] },
      { id: "DEMO-4", reference: "PO-48102", carrier: "Redline Freight", appointmentAt: ago(400), arrivedAt: ago(420), departedAt: ago(230), events: [{ type: "gate_in", at: ago(420) }, { type: "departed", at: ago(230) }] },
    ];
    rows.push(
      { id: "DEMO-5", reference: "PO-47990", carrier: "Northstar Carriers", appointmentAt: ago(900), arrivedAt: ago(880), departedAt: ago(700), events: [{ type: "gate_in", at: ago(880) }, { type: "departed", at: ago(700) }],
        dispute: { status: "OPEN", invoicedCents: 24000, supportedCents: 7500, overbilledCents: 16500, openedAt: ago(60) } },
    );
    rows[3].dispute = { status: "RESOLVED", invoicedCents: 22500, supportedCents: 7500, overbilledCents: 15000, settledCents: 7500, recoveredCents: 15000, openedAt: ago(200), resolvedAt: ago(30) };
    for (const r of rows) await store.saveLoad({ excluded: [], demo: true, createdAt: ago(500), seededAt: new Date(t).toISOString(), ...r });
    return { seeded: rows.length };
  }

  // First visit: show a populated board once, so a new installation is never empty. Never reseeds after a clear.
  async function ensureDemo() {
    if (await store.getConfig("demoSeeded")) return { seeded: false };
    const existing = await store.listLoads(1);
    await store.setConfig("demoSeeded", true);
    if (existing.length > 0) return { seeded: false };
    return seedDemo();
  }

  async function clearDemo() {
    const loads = await store.listLoads();
    const demo = loads.filter((l) => l.demo);
    for (const l of demo) await store.deleteLoad(l.id);
    await store.setConfig("demoSeeded", true);
    return { cleared: demo.length };
  }

  async function ingest(body) {
    const ref = String(body.issueKey || body.reference || "").trim();
    if (!ref) throw new UserError("issueKey or reference is required");
    let key = ref.toUpperCase();
    let load = await store.getLoad(key);
    if (!load) load = (await store.listLoads()).find((l) => String(l.reference).toLowerCase() === ref.toLowerCase());
    if (!load) throw new UserError(`unknown load ${ref}`);
    return logEvent(load.id, { type: body.type, at: body.at, note: body.note, minutes: body.minutes, source: body.source || "webhook" });
  }

  return { createLoad, exposure, logEvent, listAtRisk, draftDispute, recordDisputeOutcome, saveTerms, listTerms, scan, seedDemo, ensureDemo, clearDemo, ingest, termsFor };
}

export class UserError extends Error {}

function iso(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new UserError(`invalid date: ${v}`);
  return d.toISOString();
}
