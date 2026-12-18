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
| `test/` | 40 unit tests. Run `npm test`. |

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
