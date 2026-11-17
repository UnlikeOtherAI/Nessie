# Sign-in clients the person brings

Status: built on 2026-11-17 on the Nessie side. A vendor that will not register
a client for Nessie by itself can still be connected: the person registers an
app at the vendor and enters its client id and secret, in the chat card or the
Apps connect dialog, with one form and one writer
([MCP connectors](../../standards/mcp-connectors.md) → "A person's own
sign-in client"). Nothing here was tried against a real vendor account.

## How it works

- Connect answers `needs_client` when the sign-in has no client: a static
  entry (named sign-in addresses, `clientSource: 'operator_or_instance'`) with
  no operator client for that issuer, or a dynamic one whose authorization
  server has no registration endpoint, no client metadata document support
  and no operator client.
- The answer carries the redirect URI to register at the vendor. The form
  shows it, the app's connection fields (filled with what the person already
  typed) and the client id and a masked secret.
- `storeOwnOAuthClient` seals the client with the values it was made for, on
  the person's own connection only, and the sign-in starts with it. A
  different instance's values never use it.
- Per-instance sign-in addresses come from the filled template where a
  catalogue remote names them (ServiceNow's `/oauth_auth.do` and
  `/oauth_token.do` on the instance host,
  [templated remotes](templated-remotes.md)).

## The services whose sign-in names a registered app or an admin step

From [services.md](services.md). "Unblocked" means the person's own client
reaches the sign-in through this path once the service's catalogue entry or
definition exists; the vendor's own steps (an admin enabling MCP, a paid seat)
still apply.

| Service | Kind | Own client unblocks it? | Why |
| --- | --- | --- | --- |
| ServiceNow | Connector | Yes | The entry names the per-instance sign-in addresses; the client is registered in the person's instance |
| Zoom | Connector | Yes | A manually registered Zoom app is a pre-registered client for discovery, or the entry names Zoom's fixed addresses |
| Dropbox | Connector | Yes | A registered Dropbox app is the client |
| Box | Connector | Yes, after Box's admin step | The admin issues the custom OAuth credentials the person enters |
| Asana | Connector | Yes | A pre-registered client id and secret |
| Gong | Connector | Yes, after Gong's admin step | The tech admin's registered integration; a paid seat is still required |
| Docusign | Connector | Yes | The integration key, its secret and the redirect URI are the client |
| GitHub | Connector | Yes | A GitHub OAuth App the person registers |
| Canva | Connector | Yes | The registered Canva app, with MCP enabled in it |
| Azure DevOps | Connector | Yes, if its server publishes discovery metadata | An Entra app registration is the client |
| Microsoft Azure | Connector | Yes, if its server publishes discovery metadata | An Entra app registration is the client |
| Microsoft Dynamics 365 / Dataverse | Connector | Only if Dataverse's metadata names the scope | The Entra client works, but the Entra scope is per environment host and a catalogue scope cannot be a template yet |
| Zendesk | API app | Yes (already in the card, now in Apps) | The OAuth client from the person's Zendesk account; the Bridge enrolment concerns Zendesk's MCP, not the API |
| QuickBooks Online | API app | Yes (already in the card, now in Apps) | An Intuit developer app; the pilot and IP allowlist concern Intuit's hosted MCP, not the API |
| Shopify | API app | Yes (already in the card, now in Apps) | An app created for the store in Shopify's developer dashboard |
| LinkedIn | API app | Partly | Member scopes work with the person's app; organisation scopes need LinkedIn to approve that app |
| Datadog | Connector | No | Custom OAuth redirects need Datadog's allowlisting; its API and application keys are the way in |
| Apollo.io | Connector | No | Partner OAuth is for registered partners; the person connects with an API key |
| MongoDB Atlas | Connector | No | Service accounts use the client-credentials grant, which Nessie does not run |
| Vercel | API app | Not needed | The API app signs in with a personal token; the client approval concerns Vercel's MCP |
| Square | API app | Not needed | A personal access token; the allowlist concerns Square's MCP |
| BambooHR | API app | Not needed | An API key |
| Slack, Microsoft Teams, Outlook Mail and Calendar, OneDrive, SharePoint, WhatsApp Business, Gmail, Google Calendar | Built-in | Not through this path | They connect on their Integrations page with Nessie's own registered apps |

Services that register clients themselves (Calendly, Klaviyo, Supabase, Deel,
Clay through dynamic registration; Typeform through Nessie's client metadata
document) need no client from the person.
