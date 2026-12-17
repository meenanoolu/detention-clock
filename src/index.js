import Resolver from "@forge/resolver";
import { webTrigger } from "@forge/api";
import { makeCore, UserError } from "./core.js";
import { store } from "./store.js";
import { jira } from "./jira.js";
import { workItemContext } from "./twg.js";

const core = makeCore({ store, jira, twg: async (issueId) => {
  const cloudId = currentCloudId;
  return cloudId ? workItemContext(cloudId, issueId) : { goals: [], discussedBy: [], notes: ["cloud id unavailable"] };
} });

// The cloud id arrives in the invocation context. Keep it for the Teamwork Graph call within this invocation.
let currentCloudId = null;
const remember = (p) => { currentCloudId = p?.context?.cloudId || p?.cloudId || currentCloudId; return p; };

const keyOf = (p) => String(p?.issueKey || p?.context?.jira?.issueKey || p?.context?.extension?.issue?.key || "").trim();
const actorOf = (p) => p?.context?.accountId || "";

// Never leak stack traces to the model. Plain-language errors for user mistakes, a short one otherwise.
const guard = (name, fn) => async (payload) => {
  try {
    return await fn(remember(payload));
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    console.error(JSON.stringify({ action: name, error: String(e?.message || e) }));
    return { error: "Something went wrong reading detention data. Try again in a moment." };
  }
};

// Rovo agent actions and MCP tools
export const getDetentionExposure = guard("get-detention-exposure", (p) => core.exposure(keyOf(p)));
export const listAtRiskLoads = guard("list-at-risk-loads", () => core.listAtRisk());
export const draftDispute = guard("draft-dispute", (p) =>
  core.draftDispute(keyOf(p), { amountUsd: p.invoiceAmountUsd, billedMinutes: p.invoiceBilledMinutes }));
export const logEvent = guard("log-event", (p) =>
  core.logEvent(keyOf(p), { type: p.type, at: p.at, note: p.note, minutes: p.minutes }, actorOf(p)));

// Issue panel and global page resolver
const fromReq = (req) => ({ ...req.payload, context: req.context, issueKey: req.context?.extension?.issue?.key || req.payload?.issueKey || "" });
const definitions = new Resolver();
definitions.define("getPanel", guard("panel", async (req) => {
  const p = fromReq(req);
  const key = keyOf(p);
  const existing = await store.getLoad(key.toUpperCase());
  return { issueKey: key, tracked: !!existing, exposure: existing ? await core.exposure(key) : null, load: existing && { reference: existing.reference, carrier: existing.carrier, appointmentAt: existing.appointmentAt } };
}));
definitions.define("createLoad", guard("create-load", async (req) => { const p = fromReq(req); await core.createLoad(keyOf(p), p); return { ok: true }; }));
definitions.define("logEvent", guard("panel-log", (req) => { const p = fromReq(req); return core.logEvent(keyOf(p), p, actorOf(p)); }));
definitions.define("draftDispute", guard("panel-dispute", (req) => { const p = fromReq(req); return core.draftDispute(keyOf(p), { amountUsd: p.amountUsd, billedMinutes: p.billedMinutes }); }));
definitions.define("getBoard", guard("board", () => core.listAtRisk()));
definitions.define("seedDemo", guard("seed", () => core.seedDemo()));
definitions.define("saveTerms", guard("terms", async (req) => {
  const p = req.payload || {};
  await store.saveTerms(p.carrier || "_default", { freeMinutes: p.freeMinutes, ratePerHour: p.ratePerHour, incrementMinutes: p.incrementMinutes, capUsd: p.capUsd, startRule: p.startRule });
  return { ok: true };
}));
definitions.define("getSetup", guard("setup", async () => {
  let token = await store.getConfig("ingestToken");
  if (!token) { token = crypto.randomUUID(); await store.setConfig("ingestToken", token); }
  let url = null;
  try { url = await webTrigger.getUrl("ingest-trigger"); } catch { /* not available in this context */ }
  return { token, url, terms: await store.getTerms("_default") };
}));
export const resolver = definitions.getDefinitions();

// Web trigger: a yard system or TMS posts gate events. Bearer token required.
const header = (h, name) => {
  for (const k of Object.keys(h || {})) if (k.toLowerCase() === name) return [].concat(h[k])[0];
  return "";
};
const reply = (statusCode, body) => ({ statusCode, headers: { "Content-Type": ["application/json"] }, body: JSON.stringify(body) });
export const ingest = async (req) => {
  try {
    const token = await store.getConfig("ingestToken");
    const auth = String(header(req.headers, "authorization")).replace(/^Bearer\s+/i, "");
    if (!token || auth !== token) return reply(401, { error: "unauthorized" });
    let body;
    try { body = JSON.parse(req.body || "{}"); } catch { return reply(400, { error: "body must be JSON" }); }
    const r = await core.ingest(body);
    return reply(200, { ok: true, state: r.state, exposure: r.exposure, duplicate: !!r.duplicate });
  } catch (e) {
    if (e instanceof UserError) return reply(422, { error: e.message });
    console.error(JSON.stringify({ action: "ingest", error: String(e?.message || e) }));
    return reply(500, { error: "internal error" });
  }
};

// Scheduled scan
export const scan = async () => {
  try {
    console.log(JSON.stringify({ action: "scan", ...(await core.scan()) }));
  } catch (e) {
    console.error(JSON.stringify({ action: "scan", error: String(e?.message || e) }));
  }
};
