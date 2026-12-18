import test from "node:test";
import assert from "node:assert/strict";
import { makeIngest, safeEqual } from "../src/ingest.js";
import { UserError } from "../src/core.js";

const mk = ({ token = "secret-token", ingest = async () => ({ state: "ACCRUING", exposure: "$40.00" }) } = {}) => {
  const errors = [];
  const handler = makeIngest({ store: { getConfig: async () => token }, core: { ingest }, log: (m) => errors.push(m) });
  return { handler, errors };
};
const req = (auth, body, key = "authorization") => ({ headers: auth === null ? {} : { [key]: [auth] }, body });

test("safeEqual compares exactly", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", "x"), false);
});

test("rejects missing, wrong and unconfigured tokens with 401", async () => {
  const { handler } = mk();
  assert.equal((await handler(req(null, "{}"))).statusCode, 401);
  assert.equal((await handler(req("Bearer nope", "{}"))).statusCode, 401);
  assert.equal((await handler(req("Bearer ", "{}"))).statusCode, 401);
  const none = mk({ token: null });
  assert.equal((await none.handler(req("Bearer anything", "{}"))).statusCode, 401);
});

test("accepts the right token, any header case, with or without Bearer", async () => {
  const { handler } = mk();
  const a = await handler(req("Bearer secret-token", JSON.stringify({ reference: "PO-1", type: "gate_in" })));
  assert.equal(a.statusCode, 200);
  assert.equal(JSON.parse(a.body).exposure, "$40.00");
  assert.equal((await handler(req("secret-token", "{}", "Authorization"))).statusCode, 200);
});

test("bad bodies give 400 and user errors give 422", async () => {
  const { handler } = mk();
  assert.equal((await handler(req("Bearer secret-token", "not json"))).statusCode, 400);
  assert.equal((await handler(req("Bearer secret-token", "[1,2]"))).statusCode, 400);
  const bad = mk({ ingest: async () => { throw new UserError("unknown load X"); } });
  const r = await bad.handler(req("Bearer secret-token", "{}"));
  assert.equal(r.statusCode, 422);
  assert.match(r.body, /unknown load X/);
});

test("unexpected failures give a generic 500 and are logged", async () => {
  const boom = mk({ ingest: async () => { throw new Error("db exploded: secret detail"); } });
  const r = await boom.handler(req("Bearer secret-token", "{}"));
  assert.equal(r.statusCode, 500);
  assert.ok(!r.body.includes("secret detail"));
  assert.equal(boom.errors.length, 1);
});
