// Teamwork Graph client. Curated queries only; raw Cypher is refused for apps.
// Lessons from the public Preview API:
// - Operation names must look like company_operation. A bad name returns HTTP 200 with an errors array.
// - Curated connections return at most 25 rows per page.
// - A rate-limited call can return zero rows. Treat "empty plus errors" as "could not read".
// - requestTeamworkGraph exists on asUser() only, so results are permission-filtered for the caller.
import api from "@forge/api";

const OP_PREFIX = "detclock_";
const PAGE_SIZE = 25;
const TRANSIENT = /RATE_LIMIT|THROTTL|429|502|503|504/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

async function twg(opName, query, variables) {
  const operationName = `${OP_PREFIX}${opName}`;
  const text = query.replace("query OP", `query ${operationName}`);
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let json = null;
    try {
      const res = await api.asUser().requestTeamworkGraph(text, variables, operationName);
      status = res.status;
      json = await res.json().catch(() => null);
    } catch (e) {
      json = { errors: [{ message: String(e?.message || e) }] };
    }
    const errors = Array.isArray(json?.errors) ? json.errors : [];
    const err = errors[0] ? String(errors[0].message).slice(0, 160) : status >= 400 ? `http-${status}` : null;
    if (!err && json?.data) return { ok: true, data: json.data };
    if (attempt < 3 && TRANSIENT.test(`${err} ${status}`)) {
      await sleep(Math.min(1200, 200 * 2 ** attempt) + Math.floor(Math.random() * 250));
      continue;
    }
    return { ok: false, error: err || "no-data" };
  }
}

async function twgAll(opName, query, variables, field, maxPages = 2) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const r = await twg(opName, query, { ...variables, first: PAGE_SIZE, after });
    if (!r.ok) return { ok: nodes.length > 0, nodes, error: r.error };
    const conn = r.data?.[field];
    if (!conn || !Array.isArray(conn.edges)) return { ok: false, nodes, error: "no-connection" };
    for (const e of conn.edges) if (e?.node) nodes.push(e.node);
    if (!conn.pageInfo?.hasNextPage || !conn.pageInfo?.endCursor) return { ok: true, nodes };
    after = conn.pageInfo.endCursor;
  }
  return { ok: true, nodes };
}

const Q = {
  comments: `query OP($id: ID!, $since: String!, $first: Int, $after: String) {
    jiraWorkItemComments(id: $id, since: $since, first: $first, after: $after) {
      edges { node { ... on JiraWorkItemComment { createdAt author { name ... on AtlassianUser { accountId } } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  goals: `query OP($id: ID!, $first: Int, $after: String) {
    jiraWorkItemGoals(id: $id, first: $first, after: $after) {
      edges { node { ... on AtlassianGoal { name url } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
};

// Goals a work item serves and the people who discussed it, read from Teamwork Graph.
// Never throws. Failures come back as notes so the agent can say "may be incomplete".
export async function workItemContext(cloudId, issueId) {
  const notes = [];
  const id = workItemAri(cloudId, issueId);
  const [comments, goals] = await Promise.all([
    twgAll("comments", Q.comments, { id, since: "P365D" }, "jiraWorkItemComments"),
    twgAll("goals", Q.goals, { id }, "jiraWorkItemGoals", 1),
  ]);
  if (!comments.ok) notes.push(`discussion could not be read: ${comments.error}`);
  if (!goals.ok) notes.push(`goals could not be read: ${goals.error}`);
  const counts = new Map();
  for (const c of comments.nodes) {
    const n = c.author?.name;
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  return {
    goals: goals.nodes.map((g) => ({ name: g.name, url: g.url })),
    discussedBy: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, comments]) => ({ name, comments })),
    notes,
  };
}
