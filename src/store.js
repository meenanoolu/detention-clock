// Loads, carrier terms and config live in Forge KVS, scoped to the installation. No external storage.
import { kvs, WhereConditions } from "@forge/kvs";
import { carrierKey } from "./engine.js";

const LOAD = "load:";
const TERMS = "terms:";
const CFG = "cfg:";

export const store = {
  async getLoad(id) {
    return (await kvs.get(LOAD + id)) || null;
  },
  async saveLoad(load) {
    await kvs.set(LOAD + load.id, load);
    return load;
  },
  async deleteLoad(id) {
    await kvs.delete(LOAD + id);
  },
  async listLoads(max = 300) {
    const out = [];
    let cursor;
    do {
      let q = kvs.query().where("key", WhereConditions.beginsWith(LOAD)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      out.push(...page.results.map((r) => r.value));
      cursor = page.nextCursor;
    } while (cursor && out.length < max);
    return out;
  },
  async getTerms(carrier) {
    return (await kvs.get(TERMS + carrierKey(carrier))) || (await kvs.get(TERMS + "_default")) || null;
  },
  async saveTerms(carrier, terms) {
    await kvs.set(TERMS + carrierKey(carrier), terms);
    return terms;
  },
  async listTerms(max = 100) {
    const page = await kvs.query().where("key", WhereConditions.beginsWith(TERMS)).limit(max).getMany();
    return page.results.map((r) => r.value);
  },
  async getConfig(name) {
    return (await kvs.get(CFG + name)) ?? null;
  },
  async setConfig(name, value) {
    await kvs.set(CFG + name, value);
  },
};
