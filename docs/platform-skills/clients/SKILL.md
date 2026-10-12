---
name: clients
description: Work with Nessie Clients CRM records through authorized DeepCRM operations, customer conversations, or spreadsheet imports in a configured team.
---

# Clients

Choose the workflow that fits the request:

- For answering customers or handing a conversation to a person, read
  [Conversations](references/conversations.md).
- For finding, adding or editing CRM records, including contacts and businesses, read
  [Records](references/records.md).
- For spreadsheet import or a paused import, read
  [Import clients](references/import-clients.md).

For CRM work, prefer the authorised operations in `tool_catalog`'s `deep-crm`
capability when available. The `clients_*` tools handle customer conversations;
they are a separate capability. Use the UI for spreadsheet import and work
without a suitable available operation. A missing channel or CRM choice needs
the setup-clients skill.
