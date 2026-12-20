---
name: connect-sentry
description: Guide a developer through connecting Sentry issue webhooks and read-only Sentry MCP access to a Nessie project using Nessie's exact signed-webhook contract. Use when wiring crash reporting or Sentry triage.
---

# Connect Sentry crash triage to a Nessie project

Follow Nessie's exact Sentry intake contract — routing is structural (Sentry org + project slug → Nessie project, native board, Bug type, and epic), never based on error-message text or severity keyword rules.

## 1. Check what is already connected

- Inspect connected tools via `tool_catalog` to see if Sentry MCP read tools are already available, and check the project's board, Bug type, and epics via `project_structure_read` (when granted).
- Ask the developer which Sentry organisation slug, Sentry project slug(s), and destination Nessie board + epic(s) should receive Bug tickets. (You cannot list existing triggers programmatically — ask if a Sentry webhook trigger already exists.)

## 2. Walk the developer through the exact setup order

1. **Create the Sentry internal integration first:** In **Sentry → Settings → Developer Settings → Custom Integrations**, create an internal integration and copy its **Client Secret**.
2. **Create the Nessie webhook trigger:** In **Agent → Schedule** or **Admin → Automations → Schedules and triggers**, create a **Webhook trigger** for the triage agent, choose **Webhook source: Sentry**, paste Sentry's **Client Secret** into Nessie's password field, and choose the **Nessie project, native board, Bug type, and one epic per Sentry project slug**. Place the trigger in a channel of that destination project.
   - Default mode is **New and regressed issues** (`new_issues`, at most one follow-up per issue per UTC day). **Every error event** (`every_event`) also requires subscribing to `error` webhooks and a Sentry Business or Enterprise plan.
3. **Copy Nessie's Webhook URL back into Sentry:** After creating the trigger, copy Nessie's generated **Webhook URL** into the Sentry custom integration and subscribe to `issue` webhooks.
4. **Grant read-only investigation access:**
   - Connect Sentry in **Admin → Apps** using a project-shared read-only integration token (for Sentry's remote MCP server, explicit-token auth uses `Sentry-Bearer`, not personal OAuth) and grant the triage agent only the read tools it needs.
   - On the agent's **Access** tab, enable **Read Ticket** and **Update Ticket** so the unattended triage run can inspect the routed Bug and append findings without changing epic, type, or assignment.

## 3. Verify with a real signed event

Remember `Run now` is unavailable for Sentry webhook triggers — verify by triggering or sending a real signed Sentry issue event and confirming one Bug ticket is created on the target board and epic.
