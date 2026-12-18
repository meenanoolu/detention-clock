// Pure detention engine. No Forge imports, so it is fully unit-testable.
// Money is handled in integer cents to avoid float drift.

export const DEFAULT_TERMS = Object.freeze({
  freeMinutes: 120, // free time before detention starts
  ratePerHour: 75, // dollars per hour
  incrementMinutes: 15, // billing increment, rounded up
  capUsd: 0, // 0 = no cap
  startRule: "later", // "later" = later of appointment and arrival, "arrival", "appointment"
  warnMinutes: 30, // warn this long before free time ends
});

const MIN = 60000;
const toMs = (v) => (v ? new Date(v).getTime() : NaN);
const has = (v) => Number.isFinite(toMs(v));

export function normalizeTerms(t = {}) {
  const num = (v, d, min = 0) => (Number.isFinite(Number(v)) && Number(v) >= min && v !== "" && v !== null ? Number(v) : d);
  const startRule = ["later", "arrival", "appointment"].includes(t.startRule) ? t.startRule : DEFAULT_TERMS.startRule;
  return {
    freeMinutes: num(t.freeMinutes, DEFAULT_TERMS.freeMinutes),
    ratePerHour: num(t.ratePerHour, DEFAULT_TERMS.ratePerHour),
    incrementMinutes: Math.max(1, num(t.incrementMinutes, DEFAULT_TERMS.incrementMinutes, 1)),
    capUsd: num(t.capUsd, DEFAULT_TERMS.capUsd),
    startRule,
    warnMinutes: num(t.warnMinutes, DEFAULT_TERMS.warnMinutes),
  };
}

// Storage key for a carrier. Empty, "_default" and "Default" all mean the shared default terms.
export function carrierKey(c) {
  const raw = String(c ?? "").trim();
  if (!raw || ["_default", "default"].includes(raw.toLowerCase())) return "_default";
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "_default";
}

// Strict validation for user-entered terms. Throws Error with a plain message.
export function validateTerms(t = {}) {
  const need = (name, label, min) => {
    const v = Number(t[name]);
    if (t[name] === "" || t[name] === null || t[name] === undefined || !Number.isFinite(v) || v < min) {
      throw new Error(`${label} must be a number${min > 0 ? ` of at least ${min}` : " of 0 or more"}.`);
    }
    return v;
  };
  const startRule = t.startRule ?? "later";
  if (!["later", "arrival", "appointment"].includes(startRule)) throw new Error("Clock start must be later, arrival or appointment.");
  return {
    freeMinutes: need("freeMinutes", "Free minutes", 0),
    ratePerHour: need("ratePerHour", "Rate per hour", 0),
    incrementMinutes: need("incrementMinutes", "Billing increment", 1),
    capUsd: t.capUsd === undefined || t.capUsd === "" ? 0 : need("capUsd", "Cap", 0),
    startRule,
  };
}

export function clockStart(load, terms) {
  const a = has(load.arrivedAt) ? toMs(load.arrivedAt) : NaN;
  const p = has(load.appointmentAt) ? toMs(load.appointmentAt) : NaN;
  if (!Number.isFinite(a)) return null; // no arrival, no clock
  if (terms.startRule === "arrival") return a;
  if (terms.startRule === "appointment") return Number.isFinite(p) ? p : a;
  return Number.isFinite(p) ? Math.max(a, p) : a;
}

const excludedTotal = (load) =>
  (load.excluded || []).reduce((s, e) => s + (Number(e.minutes) > 0 ? Number(e.minutes) : 0), 0);

// state: PENDING (not arrived) | ON_CLOCK | FREE_TIME_ENDING | ACCRUING | CLOSED
export function compute(load, termsIn, now = new Date()) {
  const terms = normalizeTerms(termsIn);
  const start = clockStart(load, terms);
  if (start === null) {
    return { state: "PENDING", terms, elapsedMinutes: 0, billableMinutes: 0, amountCents: 0, minutesToDetention: null, clockStart: null };
  }
  const closed = has(load.departedAt);
  const end = closed ? toMs(load.departedAt) : toMs(now);
  const gross = Math.max(0, Math.floor((end - start) / MIN));
  const excluded = Math.min(gross, excludedTotal(load));
  const elapsed = gross - excluded;
  const over = Math.max(0, elapsed - terms.freeMinutes);
  const billable = over === 0 ? 0 : Math.ceil(over / terms.incrementMinutes) * terms.incrementMinutes;
  let cents = Math.round((billable / 60) * terms.ratePerHour * 100);
  const capped = terms.capUsd > 0 && cents > terms.capUsd * 100;
  if (capped) cents = Math.round(terms.capUsd * 100);
  const toDetention = terms.freeMinutes - elapsed;
  let state = "ON_CLOCK";
  if (closed) state = "CLOSED";
  else if (over > 0) state = "ACCRUING";
  else if (toDetention <= terms.warnMinutes) state = "FREE_TIME_ENDING";
  return {
    state,
    terms,
    clockStart: new Date(start).toISOString(),
    elapsedMinutes: elapsed,
    excludedMinutes: excluded,
    billableMinutes: billable,
    amountCents: cents,
    capped,
    minutesToDetention: closed ? null : toDetention,
    burnPerHourCents: state === "ACCRUING" && !capped ? Math.round(terms.ratePerHour * 100) : 0,
  };
}

export const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
export const hm = (m) => {
  const s = m < 0 ? "-" : "";
  const a = Math.abs(Math.round(m));
  return `${s}${Math.floor(a / 60)}h ${String(a % 60).padStart(2, "0")}m`;
};

// Apply a gate event to a load and return a new load. Idempotent: a repeated event is ignored.
export const EVENT_TYPES = ["gate_in", "dock_in", "departed", "carrier_delay"];
export function applyEvent(load, ev) {
  if (!EVENT_TYPES.includes(ev.type)) throw new Error(`unknown event type: ${ev.type}`);
  const at = ev.at ? new Date(ev.at) : new Date();
  if (Number.isNaN(at.getTime())) throw new Error("invalid timestamp");
  const iso = at.toISOString();
  const events = [...(load.events || [])];
  const dup = events.some((e) => e.type === ev.type && e.at === iso && (ev.type !== "carrier_delay" || e.minutes === Number(ev.minutes)));
  if (dup) return { ...load, events, duplicate: true };
  const next = { ...load, events: [...events, { type: ev.type, at: iso, note: ev.note || "", source: ev.source || "manual", minutes: ev.minutes }] };
  if (ev.type === "gate_in") next.arrivedAt = load.arrivedAt && toMs(load.arrivedAt) <= at.getTime() ? load.arrivedAt : iso;
  if (ev.type === "dock_in") next.dockedAt = iso;
  if (ev.type === "departed") {
    if (has(load.arrivedAt) && at.getTime() < toMs(load.arrivedAt)) throw new Error("departure is before arrival");
    next.departedAt = iso;
  }
  if (ev.type === "carrier_delay") {
    const m = Number(ev.minutes);
    if (!(m > 0)) throw new Error("carrier_delay needs minutes > 0");
    next.excluded = [...(load.excluded || []), { minutes: m, reason: ev.note || "carrier-caused delay", at: iso }];
  }
  return next;
}

// Compare a carrier invoice with the computed amount and explain the gap.
export function disputeAnalysis(load, termsIn, invoice, now = new Date()) {
  const r = compute(load, termsIn, now);
  const invCents = Math.round(Number(invoice.amountUsd || 0) * 100);
  const invMinutes = Number(invoice.billedMinutes || 0);
  const diff = invCents - r.amountCents;
  const findings = [];
  if (r.state === "PENDING") findings.push("No arrival is recorded, so no detention can be supported.");
  if (invMinutes > r.billableMinutes) findings.push(`Invoice bills ${invMinutes} min but the evidence supports ${r.billableMinutes} billable min.`);
  if (r.excludedMinutes > 0) findings.push(`${r.excludedMinutes} min were carrier-caused and are excluded from the clock.`);
  if (r.terms.startRule === "later" && has(load.appointmentAt) && has(load.arrivedAt) && toMs(load.arrivedAt) < toMs(load.appointmentAt)) {
    findings.push("Carrier arrived before the appointment. Under the contract the clock starts at the appointment, not at arrival.");
  }
  if (r.capped) findings.push(`The contract caps detention at ${usd(r.terms.capUsd * 100)}.`);
  const verdict = diff <= 0 ? "ACCEPT" : r.amountCents === 0 ? "REJECT" : "PARTIAL";
  return { verdict, computedCents: r.amountCents, invoicedCents: invCents, overbilledCents: Math.max(0, diff), findings, result: r };
}

export function disputeLetter(load, termsIn, invoice, now = new Date()) {
  const a = disputeAnalysis(load, termsIn, invoice, now);
  const r = a.result;
  const lines = [];
  lines.push(`Re: Detention invoice for load ${load.reference || load.issueKey || load.id}${load.carrier ? ` (${load.carrier})` : ""}`);
  lines.push("");
  if (a.verdict === "ACCEPT") {
    lines.push(`We reviewed your detention charge of ${usd(a.invoicedCents)}. Our records support ${usd(a.computedCents)}, so we approve it.`);
  } else {
    lines.push(`We reviewed your detention charge of ${usd(a.invoicedCents)}. Our records support ${usd(a.computedCents)}${a.verdict === "REJECT" ? " (no detention is owed)" : ""}. We are disputing ${usd(a.overbilledCents)}.`);
  }
  lines.push("");
  lines.push("Evidence timeline (UTC):");
  const evs = [...(load.events || [])].sort((x, y) => toMs(x.at) - toMs(y.at));
  if (has(load.appointmentAt)) lines.push(`- Appointment: ${new Date(load.appointmentAt).toISOString()}`);
  for (const e of evs) lines.push(`- ${e.type.replace("_", " ")}: ${e.at}${e.minutes ? ` (${e.minutes} min)` : ""}${e.note ? ` - ${e.note}` : ""}`);
  lines.push("");
  lines.push(`Terms applied: ${r.terms.freeMinutes} free min, ${usd(r.terms.ratePerHour * 100)}/hr, ${r.terms.incrementMinutes}-min increments, clock start = ${r.terms.startRule}.`);
  if (r.state !== "PENDING") lines.push(`Clock start ${r.clockStart}; elapsed ${hm(r.elapsedMinutes)} after ${r.excludedMinutes} min excluded; billable ${r.billableMinutes} min = ${usd(r.amountCents)}.`);
  if (a.findings.length) {
    lines.push("");
    lines.push("Findings:");
    for (const f of a.findings) lines.push(`- ${f}`);
  }
  lines.push("");
  lines.push(a.verdict === "ACCEPT" ? "No further action needed." : "Please reissue the invoice for the supported amount, or send your gate records for review.");
  return { letter: lines.join("\n"), analysis: a };
}

// Rank loads by money at stake: accruing first, then closest to free-time end.
export function rankLoads(items) {
  const order = { ACCRUING: 0, FREE_TIME_ENDING: 1, ON_CLOCK: 2, PENDING: 3, CLOSED: 4 };
  return [...items].sort((a, b) => {
    const d = order[a.result.state] - order[b.result.state];
    if (d) return d;
    if (a.result.state === "ACCRUING") return b.result.amountCents - a.result.amountCents;
    return (a.result.minutesToDetention ?? 1e9) - (b.result.minutesToDetention ?? 1e9);
  });
}
