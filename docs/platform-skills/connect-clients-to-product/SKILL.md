---
name: connect-clients-to-product
description: Connect customer conversations in Clients and CRM signals into product tickets and weekly demand synthesis without exposing private customer transcripts to board readers. Use when linking Clients support/sales to Engineering.
---

# Connect Clients and customer demand to Engineering

Turn real customer pain, bug reports, and feature demand from Clients and CRM into engineering tickets while keeping private customer conversations strictly inside their disclosure boundary.

## 1. Two clean paths (never copy raw private transcripts)

- **Immediate bugs (real-time):** Support or a human uses **Create ticket** / **Create ticket from this message** on a Clients conversation. That creates a bi-directionally linked ticket on the project board while keeping the customer thread visible only to authorized Clients viewers.
- **Feature demand & recurring friction (weekly synthesis):** On a weekly schedule (or on request), aggregate anonymized themes across Clients conversations, contact forms, and connected CRM/helpdesk tools (DeepCRM, HubSpot, Intercom, Zendesk, Freshdesk) into a short **Demand Brief** in Project Docs (`kb_draft_write` + `kb_publish_request`).

## 2. Route Brownfield vs Greenfield cleanly

- **Brownfield (existing behaviour broken, slow, confusing, or unsafe):** Create or link a board ticket with clear reproduction steps, frequency/impact count, and an objective verification oracle (test, metric, or screenshot) — never raw customer PII.
- **Greenfield (new capability or workflow):** Do **not** drop straight into coding tickets. Open a short discovery thread or spec candidate (`grill-with-docs` → `to-spec`) so a person confirms whether this fits the product direction first.

## 3. Close the loop

When a ticket linked to a Clients conversation ships to Done, post a concise plain-language summary on the ticket so the Clients team knows the fix is live and can reply to the waiting customer. Record the project's customer-to-ticket intake rules and weekly synthesis cadence in Project `development.md`.
