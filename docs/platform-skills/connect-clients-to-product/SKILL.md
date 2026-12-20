---
name: connect-clients-to-product
description: Link customer conversations in Nessie Clients to engineering project tickets while strictly respecting Nessie's Clients disclosure boundary. Use when connecting customer demand or support reports to a product backlog.
---

# Connect Clients demand to product tickets safely

Turn recurring customer issues and feature requests into traceable engineering work **without violating Nessie's Clients disclosure boundary**.

## 1. Respect the disclosure boundary (hard rule)

- **Never copy raw Clients conversation transcripts or customer personal data into Project Docs or public project channels.** Use Nessie's supported handoff path (`clients_support_report` / "Technical triage for Support") or an authorized person's customer-agnostic engineering summary when reporting product defects.
- Keep customer-facing correspondence inside **Clients** and reference engineering work via Nessie's native ticket links (`CommsConversationTicket`), which automatically surface linked tickets on **Project Overview**.

## 2. Workflow when bridging Clients and Engineering

1. **Inspect existing project tickets first:** Use `ticket_list` / `ticket_search` (when granted) to see if an open Bug or Feature ticket already covers the engineering problem.
2. **Link, do not copy:** Have the authorized Clients workflow or human operator link the conversation to the existing (or newly created) project ticket so engineering sees the ticket priority and Clients-linked count without exposing private customer transcripts.
3. **Clarify engineering specs separately:** Turn the underlying product need into concrete, customer-agnostic engineering requirements via `grill-with-docs` and `to-spec` before coding.
4. **Close the loop cleanly:** Once the ticket ships and is verified, notify the Clients-side owner/channel according to `development.md` so the customer gets an accurate update.
