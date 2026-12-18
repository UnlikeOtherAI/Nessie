---
name: navigate-nessie
description: Find the right Nessie screen or give a named link to a project, document, conversation, agent or settings page.
---

# Navigate Nessie

Find the resource through the available lookup tools first. Reuse a returned
named link. If there is no link, call `nessie_link` with the returned name and
IDs; the tool formats a route and does not discover or authorize the resource.

For a person asking how or where to do something, read `nessie_help` when you
hold it: it returns the steps from the published guide and the page to open.
Give the steps in their language and link the page. Call `nessie_open_page` only
when they ask to be taken there. Without it, give the owning screen and the
short path from their current screen. Read
[Homes and links](references/homes-and-links.md) for navigation and required
link context. Read the relevant Browser or Clients skill only when actually
working in those surfaces.
