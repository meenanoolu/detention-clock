# Detention Clock: Privacy Policy

Detention Clock is an Atlassian Forge app for Jira Cloud.

## What the app stores
- Load records you create (Jira work item key, PO reference, carrier name, appointment, arrival and departure times, gate events, carrier-delay minutes, dispute amounts and outcomes).
- Per-carrier billing terms you enter (free time, hourly rate, billing increment, cap).
- A web-trigger access token for your installation.

All of this is kept in Atlassian Forge storage, scoped to your Atlassian site. It is not copied anywhere else.

## What the app reads and writes in your site
- Reads Jira work items you choose to track, and, to add context, Teamwork Graph data such as linked goals and comments.
- Writes comments and a label on work items you track.
- Account IDs of users who log events are stored with those events.

## What the app does not do
- It makes no requests to servers outside Atlassian. The app declares no external network access.
- It does not sell, share or use your data for advertising or model training.

## Rovo agent
When you use the Detention Clock Rovo agent, the app returns load data from your site's Forge storage to Atlassian Rovo, under Atlassian's own terms.

## Deleting your data
Uninstalling the app removes its Forge storage for your site. Sample (DEMO) loads can be removed from the Detention Board with "Clear demo data".

## Contact
Questions: https://github.com/meenanoolu/detention-clock/issues
