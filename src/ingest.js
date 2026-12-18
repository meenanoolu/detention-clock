// Web trigger handler. Dependencies are injected so the auth rules are unit-testable.
import { UserError } from "./core.js";

const header = (h, name) => {
  for (const k of Object.keys(h || {})) if (k.toLowerCase() === name) return [].concat(h[k])[0] || "";
  return "";
};
const reply = (statusCode, body) => ({ statusCode, headers: { "Content-Type": ["application/json"] }, body: JSON.stringify(body) });

// Constant-time comparison so response time does not leak how much of a token matched.
export function safeEqual(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

export function makeIngest({ store, core, log = console.error }) {
  return async (req) => {
    try {
      const token = await store.getConfig("ingestToken");
      const auth = String(header(req?.headers, "authorization")).replace(/^Bearer\s+/i, "");
      if (!token || !auth || !safeEqual(auth, token)) return reply(401, { error: "unauthorized" });
      let body;
      try {
        body = JSON.parse(req.body || "{}");
      } catch {
        return reply(400, { error: "body must be JSON" });
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { error: "body must be a JSON object" });
      const r = await core.ingest(body);
      return reply(200, { ok: true, state: r.state, exposure: r.exposure, duplicate: !!r.duplicate });
    } catch (e) {
      if (e instanceof UserError) return reply(422, { error: e.message });
      log(JSON.stringify({ action: "ingest", error: String(e?.message || e) }));
      return reply(500, { error: "internal error" });
    }
  };
}
