// Thin Jira helpers. Scheduled and web-trigger runs have no user, so they use asApp().
import api, { route } from "@forge/api";

const adf = (text) => ({
  version: 1,
  type: "doc",
  content: String(text)
    .split("\n")
    .map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
});

export const jira = {
  async issueInfo(issueKey) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,status`);
    if (!r.ok) return null;
    const j = await r.json();
    return { id: j.id, key: j.key, summary: j.fields?.summary || "", status: j.fields?.status?.name || "" };
  },
  async comment(issueKey, text) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ body: adf(text) }),
    });
    return r.ok;
  },
  async label(issueKey, label, on) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ update: { labels: [{ [on ? "add" : "remove"]: label }] } }),
    });
    return r.ok;
  },
};
