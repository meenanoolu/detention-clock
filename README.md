# Detention Clock

Live detention clocks, dollar exposure and evidence-backed dispute letters for logistics teams, inside Jira.
Built on Atlassian Forge, Rovo and Teamwork Graph for Codegeist 2026 (Specialized Industries).

## The problem
Carriers bill detention when a truck waits past free time at your dock. Shippers lose money twice: they do not
notice detention accruing in time to act, and they pay inflated invoices because the gate times live in a yard
system, a spreadsheet or someone's head.

## What it does
- **Live clock per load.** Each load is a Jira work item. The clock starts at the later of appointment and arrival
  (configurable), subtracts carrier-caused delays, rounds up to the billing increment and applies the cap.
- **Exposure board.** A Jira page ranks loads by money at stake, with total exposure.
- **Early warning.** A scheduled scan comments and labels `detention-risk` once when free time is about to end and
  once when detention starts accruing. No repeat spam.
- **Evidence timeline.** Every gate event is also a Jira comment, so the audit trail lives where the team works.
- **Dispute packets.** Give it the carrier's invoice. It computes what the evidence supports, explains the gap and
  drafts the letter.
- **Recovered-money ledger.** A drafted dispute is tracked as open. Recording the settled amount moves the difference
  into "Recovered", so the board shows exposure, money in dispute and money recovered.
- **Per-carrier contract terms.** Free time, rate, increment, cap and clock-start rule per carrier, with a default.
- **Rovo agent and MCP.** Ask "which loads are accruing?" in Rovo, or from any MCP client once an admin enables it.
- **Teamwork Graph.** Exposure answers include the goals a load serves and who has been discussing it.
- **Yard integration.** A secured web trigger accepts gate events from a yard system or TMS.

## How to test it (for judges)

**Install:** use the installation link in the Devpost submission and install on a Jira Cloud site where you are a site admin. Rovo features need a site with Rovo enabled.

1. **Detention Board.** In Jira, open Apps, then Detention Board. On first open it shows three active sample loads (accruing, free time ending, on clock). Two more closed sample loads feed the In dispute ($165) and Recovered ($150) totals. Sample data never touches Jira. Use "Clear demo data" to remove it.
2. **Track a real load.** Open any Jira work item and open the Detention Clock panel. Enter a PO reference, carrier and appointment time, then press Track. Press Gate in, and watch the state change and a comment appear on the work item. Press Docked and Departed to close it.
3. **Carrier delay.** Log carrier-caused minutes. They are excluded from billable time.
4. **Dispute.** On a departed load, enter the amount the carrier invoiced and draft a dispute. You get a supported amount, the overbilled amount, a letter and an evidence timeline. Record the settled amount and the recovered total appears on the board.
5. **Terms.** On the board, open Setup and integration to set free time, hourly rate, billing increment and cap, per carrier.
6. **Rovo agent** (Rovo-enabled site). Open Rovo chat, select the **Detention Clock** agent and try: "What is my detention exposure?", "Which loads are at risk?", "Draft a dispute for DEMO-5: the carrier invoiced $240". Confirm the action card when asked.
7. **Web trigger.** Setup and integration shows the URL and bearer token. POST JSON such as `{"type":"gate_in","reference":"PO-48213"}` with `Authorization: Bearer <token>` to log yard events from outside Jira.
8. **MCP.** The five actions are also exposed through `rovo:mcp`. A site admin must allow external MCP clients for the app under Atlassian Administration, Connected apps.

## Layout
| Path | Purpose |
| --- | --- |
| `src/engine.js` | Pure detention math, events, dispute analysis. No Forge imports. |
| `src/core.js` | Application logic with injected dependencies. |
| `src/index.js` | Forge handlers: actions, resolver, web trigger, scheduled scan. |
| `src/store.js`, `src/jira.js`, `src/twg.js` | KVS, Jira REST, Teamwork Graph. |
| `src/frontend/` | UI Kit issue panel and board page. |
| `prompts/prompt.md` | Rovo agent instructions. |
| `src/ingest.js` | Web trigger handler with constant-time token check. |
| `test/` | 43 unit tests. Run `npm test`. |

## Develop
```
npm install
npm test
```
Deploying needs a Forge login. See `docs/SETUP.md`.

## Known limits
- Teamwork Graph GraphQL shapes (`jiraWorkItemComments`, `jiraWorkItemGoals`) follow the public Preview API and could
  not be run outside a live site. Failures degrade to a note, never an error.
- Web trigger auth is a shared bearer token stored in app storage.
- Rovo and MCP require a site with Rovo access. External MCP access must be enabled by a site admin.
