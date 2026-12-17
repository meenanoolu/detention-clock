// Loads, carrier terms and config live in Forge KVS, scoped to the installation. No external storage.
import { kvs, WhereConditions } from "@forge/kvs";

const LOAD = "load:";
const TERMS = "terms:";
const CFG = "cfg:";
const carrierKey = (c) => String(c || "_default").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "_default";

export const store = {
  async getLoad(id) {
    return (await kvs.get(LOAD + id)) || null;
  },
  async saveLoad(load) {
    await kvs.set(LOAD + load.id, load);
    return load;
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
  async getConfig(name) {
    return (await kvs.get(CFG + name)) ?? null;
  },
  async setConfig(name, value) {
    await kvs.set(CFG + name, value);
  },
};
