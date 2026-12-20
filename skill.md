---
name: detention-clock
description: Check truck detention exposure on Jira loads, draft a dispute against a carrier's detention invoice, log gate events, and record dispute outcomes, using the Detention Clock Forge app's MCP tools.
---

# Detention Clock skill

Detention Clock tracks freight loads as Jira work items. It computes the detention a carrier can bill (free time, hourly rate, billing increment, carrier-caused delays excluded), keeps a time-stamped evidence timeline, and drafts dispute letters. The tools below are exposed through the app's `rovo:mcp` module. They work only on a Jira Cloud site where the app is installed and where a site admin has allowed external MCP clients for it.

## Tools

| Tool | Use it to | Inputs |
|---|---|---|
| `get-detention-exposure` | See the live clock for one load: state, elapsed time, minutes until detention starts, billable minutes, dollar exposure, evidence timeline | `issueKey` (optional, like `LOG-12`) |
| `list-at-risk-loads` | List loads accruing or close to detention, ranked by money at stake, with the total | none |
| `draft-dispute` | Compare a carrier's invoice with the recorded evidence and draft a dispute letter | `invoiceAmountUsd` (required), `issueKey`, `invoiceBilledMinutes` |
| `record-dispute-outcome` | Close an open dispute with the amount the carrier finally agreed to, which feeds the recovered-money total | `settledAmountUsd` (required, 0 if withdrawn), `issueKey` |
| `log-event` | Record a gate event and comment it on the work item | `type` (required: `gate_in`, `dock_in`, `departed`, `carrier_delay`), `issueKey`, `at` (ISO 8601), `minutes` (carrier_delay only), `note` |

## How to use them

1. For "what is at risk" or "how much are we exposed", call `list-at-risk-loads`, then `get-detention-exposure` for any load the user asks about.
2. For "the carrier invoiced $X for LOAD", call `draft-dispute` with the amount. Report the supported amount, the overbilled amount and the letter exactly as returned. Do not invent amounts or times.
3. For "the carrier settled at $Y", call `record-dispute-outcome`.
4. When the user reports a truck arriving, docking or leaving, call `log-event`. Ask for the work item key if it is not clear. Never guess a time: leave `at` empty only for "now".
5. If a tool returns an error such as "not tracked as a load", relay it in plain words. Do not retry with a made-up key.

Money in the answers is in US dollars. The app stores data only in Atlassian Forge storage on the customer's site.
