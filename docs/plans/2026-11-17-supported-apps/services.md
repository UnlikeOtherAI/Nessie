# The 100 services

Generated from [services.json](services.json), the list as supplied on 2026-11-17. Its own note applies: endpoints and availability were checked against public vendor documentation; nothing was called with a real account.

- **Kind** is this plan's decision ([overview](overview.md#three-kinds-of-supported-app)).
- **Where** is the MCP endpoint for a connector, the API documentation for an API app, and the existing Nessie connector for a built-in.
- **How a person signs in** is the vendor's requirement as the list records it. A line that names a registered app, an admin step, an allowlist or a pilot means Nessie needs its own client at that vendor before sign-in works without the person bringing one.
- **Catalogue today** compares against `UnlikeOtherAI/nessie-mcp-catalog` at `769397d5`: a vendor-owned entry with the same endpoint, one with a different endpoint, or none.

Counts: 67 connectors, 17 API apps, 16 built-ins.

Built-in status, 2026-11-17: Outlook Mail, Outlook Calendar, Microsoft Teams,
OneDrive, SharePoint and Microsoft Excel are listed and working on the
Microsoft 365 connection ([Microsoft 365](../../standards/microsoft-365.md)).
They need the delegated Graph permissions listed there added to the
UnlikeOtherAI Entra app registration; reading Teams channel messages also
needs each organisation's administrator consent.

| # | Service | Slug | Priority | Kind | Where | How a person signs in | Catalogue today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Slack | `slack` | P0 | Built-in | Slack | Registered Slack app; confidential OAuth; admin policies apply. MCP is restricted to Marketplace-published or internal Slack apps; unlisted apps are prohibited. | absent |
| 2 | Microsoft Teams | `microsoft-teams` | P0 | Built-in | Microsoft 365 | Work IQ: Entra delegated auth, tenant enablement and usage billing. | different endpoint |
| 3 | Gmail | `gmail` | P0 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 4 | Outlook Mail | `outlook-mail` | P0 | Built-in | Microsoft 365 | Work IQ: Entra delegated auth, tenant enablement and usage billing. | absent |
| 5 | Google Calendar | `google-calendar` | P0 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 6 | Outlook Calendar | `outlook-calendar` | P0 | Built-in | Microsoft 365 | Work IQ: Entra delegated auth, tenant enablement and usage billing. | different endpoint |
| 7 | Zoom | `zoom` | P1 | Connector | https://mcp.zoom.us/mcp/zoom/streamable | OAuth 2.1 and PKCE; manually registered Zoom app. | same endpoint |
| 8 | Google Meet | `google-meet` | P1 | Built-in | Google Workspace | Google OAuth scopes; Workspace feature and account restrictions apply. | absent |
| 9 | Discord | `discord` | P1 | API app | https://docs.discord.com/developers/intro | Discord bot token and server permissions. | absent |
| 10 | WhatsApp Business | `whatsapp-business` | P0 | API app | https://developers.facebook.com/documentation/business-messaging/whatsapp/overview | Meta OAuth; business/app admin access; supported-client beta rollout. | absent |
| 11 | Telegram | `telegram` | P1 | API app | https://core.telegram.org/bots/api | Community server: Telegram API ID/hash and user session. | absent |
| 12 | Twilio | `twilio` | P0 | API app | https://www.twilio.com/docs/usage/api | Docs MCP needs no authentication; operational APIs require credentials. | absent |
| 13 | Google Drive | `google-drive` | P0 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 14 | Google Docs | `google-docs` | P0 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 15 | Google Sheets | `google-sheets` | P0 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 16 | Google Slides | `google-slides` | P1 | Built-in | Google Workspace | OAuth 2.0; developer-preview enrolment required. | absent |
| 17 | OneDrive | `onedrive` | P0 | Built-in | Microsoft 365 | Work IQ: Entra delegated auth, tenant enablement and usage billing. | different endpoint |
| 18 | SharePoint | `sharepoint` | P0 | Built-in | Microsoft 365 | Work IQ: Entra delegated auth, tenant enablement and usage billing. | different endpoint |
| 19 | Microsoft Excel | `microsoft-excel` | P0 | Built-in | Microsoft 365 | Microsoft identity OAuth; Files.Read or Files.ReadWrite scopes; business-stored workbooks required. | absent |
| 20 | Notion | `notion` | P0 | Connector | https://mcp.notion.com/mcp | OAuth; MCP tokens also available on Business/Enterprise. | same endpoint |
| 21 | Confluence | `confluence` | P1 | Connector | https://mcp.atlassian.com/v2/mcp | OAuth 2.1 or API token; Atlassian Cloud policies apply. | same endpoint |
| 22 | Dropbox | `dropbox` | P1 | Connector | https://mcp.dropbox.com/mcp | OAuth; custom clients register a Dropbox app. | absent |
| 23 | Box | `box` | P1 | Connector | https://mcp.box.com | Admin enables MCP and issues custom OAuth integration credentials. | absent |
| 24 | Jira | `jira` | P0 | Connector | https://mcp.atlassian.com/v2/mcp | OAuth 2.1 or API token; Atlassian Cloud policies apply. | same endpoint |
| 25 | Linear | `linear` | P0 | Connector | https://mcp.linear.app/mcp | OAuth 2.1/DCR or bearer/API key; read-only endpoint available. | same endpoint |
| 26 | Asana | `asana` | P1 | Connector | https://mcp.asana.com/v2/mcp | OAuth 2.0 with pre-registered MCP client ID and secret. | different endpoint |
| 27 | ClickUp | `clickup` | P1 | Connector | https://mcp.clickup.com/mcp | OAuth 2.1 with PKCE; personal API keys are not accepted by the official MCP. | absent |
| 28 | monday.com | `monday-com` | P1 | Connector | https://mcp.monday.com/mcp | OAuth 2.0 or personal API token; DCR/custom OAuth options for product integrations. | same endpoint |
| 29 | Trello | `trello` | P1 | Connector | https://mcp.trello.com/v1 | OAuth 2.0; one Trello workspace per connection. | absent |
| 30 | Airtable | `airtable` | P0 | Connector | https://mcp.airtable.com/mcp | OAuth or personal access token; access follows allowed bases and user permissions. | same endpoint |
| 31 | HubSpot | `hubspot` | P0 | Connector | https://mcp.hubspot.com | Create a HubSpot MCP auth app; OAuth with PKCE is required. | absent |
| 32 | Salesforce | `salesforce` | P0 | Connector | https://api.salesforce.com/platform/mcp/v1/platform/sobject-all | OAuth; enable the chosen hosted MCP server in the Salesforce org. API access and MCP entitlement must be checked. | absent |
| 33 | Microsoft Dynamics 365 / Dataverse | `microsoft-dynamics-365-dataverse` | P1 | Connector | https://{organization-host}/api/mcp | Custom Entra app with Dynamics CRM mcp.tools permission; enable server and allowlist client in each Power Platform environment. | absent |
| 34 | Pipedrive | `pipedrive` | P1 | Connector | https://mcp.pipedrive.ai/mcp | Pipedrive sign-in and OAuth authorization; inherits account permissions. | absent |
| 35 | Zoho CRM | `zoho-crm` | P1 | Connector | none documented | OAuth; select the server in Zoho CRM Setup > Developer Hub > MCP for AI Agents. | absent |
| 36 | Attio | `attio` | P1 | Connector | https://mcp.attio.com/mcp | OAuth via Attio sign-in. | absent |
| 37 | Close | `close` | P2 | Connector | https://mcp.close.com/mcp | OAuth 2.0 with DCR, or API key plus Close-Scope header. | same endpoint |
| 38 | Apollo.io | `apollo-io` | P1 | Connector | https://mcp.apollo.io/mcp | OAuth 2.0; API-key route for headless clients. Partner integrations require the partner OAuth setup. | same endpoint |
| 39 | Clay | `clay` | P1 | Connector | https://api.clay.com/v3/mcp | OAuth with mandatory PKCE; open dynamic client registration for platform integrations. | absent |
| 40 | Intercom | `intercom` | P1 | Connector | https://mcp.intercom.com/mcp | OAuth or supported bearer-token setup; use the workspace's hosted region. | absent |
| 41 | Zendesk | `zendesk` | P0 | API app | https://developer.zendesk.com/api-reference/ | Zendesk Bridge EAP enrollment and admin configuration; OAuth client for a custom provider. | absent |
| 42 | Freshdesk | `freshdesk` | P1 | API app | https://developers.freshdesk.com/api/ | Individual API key in Authorization header; current MCP docs do not support OAuth. | absent |
| 43 | ServiceNow | `servicenow` | P2 | Connector | https://{instance}.service-now.com/sncapps/mcp-server/mcp/{server-name} | Admin registers each client; OAuth authorization code flow; native or configured external identity provider; no DCR. | absent |
| 44 | Gong | `gong` | P2 | Connector | https://mcp.gong.io/mcp | OAuth 2.0; tech admin registers integration; paid seat and Gong credits required. | absent |
| 45 | Fireflies.ai | `fireflies-ai` | P1 | Connector | https://api.fireflies.ai/mcp | OAuth via Fireflies sign-in; supported clients may offer other auth methods. | same endpoint |
| 46 | Calendly | `calendly` | P1 | Connector | https://mcp.calendly.com | OAuth 2.1 + PKCE + Dynamic Client Registration required; no personal access tokens for MCP. | absent |
| 47 | Docusign | `docusign` | P1 | Connector | https://mcp.docusign.com/mcp | Custom clients require an integration key, redirect URI and OAuth configuration; demo endpoint is separate. | absent |
| 48 | PandaDoc | `pandadoc` | P2 | Connector | https://mcp.pandadoc.com/v1/mcp | OAuth sign-in; global and EU accounts must use matching endpoints. | same endpoint |
| 49 | Typeform | `typeform` | P2 | Connector | https://api.typeform.com/mcp | OAuth 2.0; current help requires client metadata (CIMD), with no personal access tokens for MCP. | same endpoint |
| 50 | GitHub | `github` | P0 | Connector | https://api.githubcopilot.com/mcp/ | OAuth or PAT. A custom host needs its own GitHub App or OAuth App for OAuth access. | same endpoint |
| 51 | GitLab | `gitlab` | P1 | Connector | https://gitlab.com/api/v4/mcp | OAuth with mcp scope or fine-grained PAT with MCP Execute permission; group/instance enablement required. | same endpoint |
| 52 | Bitbucket | `bitbucket` | P1 | Connector | https://mcp.atlassian.com/v2/mcp | Atlassian OAuth 2.1 or scoped API token; workspace and organization prerequisites apply. | same endpoint |
| 53 | Azure DevOps | `azure-devops` | P1 | Connector | https://mcp.dev.azure.com/ | Microsoft Entra OAuth; remote service requires an Entra-backed organization. Custom clients may need app registration. | same endpoint |
| 54 | Sentry | `sentry` | P0 | Connector | https://mcp.sentry.dev/mcp | OAuth; optional organization/project scoping in endpoint path. | same endpoint |
| 55 | Datadog | `datadog` | P1 | Connector | https://mcp.datadoghq.com/v1/mcp | OAuth recommended; API and application keys supported for headless use. Custom OAuth redirects may need allowlisting. | absent |
| 56 | New Relic | `new-relic` | P2 | Connector | https://mcp.newrelic.com/mcp/ | OAuth is the documented default; API-key support is client-specific. | same endpoint |
| 57 | Grafana | `grafana` | P1 | Connector | https://mcp.grafana.com/mcp | Grafana Cloud OAuth 2.1 and Assistant MCP access role; OSS server uses service-account credentials. | same endpoint |
| 58 | PagerDuty | `pagerduty` | P1 | Connector | https://mcp.pagerduty.com/mcp | OAuth or API token, as for PagerDuty REST API. | absent |
| 59 | PostHog | `posthog` | P1 | Connector | https://mcp.posthog.com/mcp | OAuth; current documentation says authentication routes users to their US/EU data region. | same endpoint |
| 60 | LaunchDarkly | `launchdarkly` | P2 | Connector | https://mcp.launchdarkly.com/mcp | OAuth; toolsets and write-access level can be scoped in query parameters. | absent |
| 61 | Figma | `figma` | P0 | Connector | https://mcp.figma.com/mcp | User authorization to Figma; feature and usage limits depend on plan and seat. | same endpoint |
| 62 | Miro | `miro` | P1 | Connector | https://mcp.miro.com | OAuth 2.1; select the team containing the desired boards. | same endpoint |
| 63 | Canva | `canva` | P1 | Connector | https://api.canva.com/connect/v1/mcp | Register an app and enable Canva MCP; OAuth with client ID/secret and individual user authorization. | different endpoint |
| 64 | Webflow | `webflow` | P1 | Connector | https://mcp.webflow.com/mcp | OAuth authorization for selected sites/workspaces. | same endpoint |
| 65 | WordPress | `wordpress` | P1 | API app | https://developer.wordpress.org/rest-api/ | WordPress.com OAuth 2.1 with MCP enabled; plan requirements apply. Self-hosted adapter authenticates separately. | absent |
| 66 | Supabase | `supabase` | P1 | Connector | https://mcp.supabase.com/mcp | Dynamic OAuth registration by default; scoped PAT or a manually registered OAuth app is also supported. | same endpoint |
| 67 | Neon | `neon` | P2 | Connector | https://mcp.neon.tech/mcp | OAuth or API key; scope to relevant projects. | same endpoint |
| 68 | MongoDB Atlas | `mongodb-atlas` | P1 | Connector | https://mcp.mongodb.com | Atlas App Connections or OAuth client-credentials service accounts; deployment permissions apply. | absent |
| 69 | Snowflake | `snowflake` | P1 | Connector | https://{account_url}/api/v2/databases/{database}/schemas/{schema}/mcp-servers/{name} | Create an account-specific MCP server and OAuth security integration; role permissions govern access. | absent |
| 70 | Databricks | `databricks` | P1 | Connector | https://{workspace-hostname}/ai-gateway/mcp-services/{mcp-name} | Databricks OAuth; Unity Gateway MCPs use ai-gateway scope and workspace grants. | absent |
| 71 | Google BigQuery | `google-bigquery` | P1 | Connector | https://bigquery.googleapis.com/mcp | Google Cloud IAM identity and OAuth credentials; project permissions apply. | absent |
| 72 | Amazon Web Services | `amazon-web-services` | P1 | Connector | https://aws-mcp.eu-west-2.api.aws/mcp | OAuth or AWS SigV4/IAM; SigV4 supports multi-account profile workflows. | absent |
| 73 | Microsoft Azure | `microsoft-azure` | P1 | Connector | https://mcp.management.azure.com | Microsoft Entra OAuth and Azure resource permissions; custom clients may require app registration. | absent |
| 74 | Google Cloud | `google-cloud` | P1 | Connector | https://cloudcli.googleapis.com/mcp | Google Cloud OAuth/IAM credentials and required API permissions. | absent |
| 75 | Cloudflare | `cloudflare` | P1 | Connector | https://mcp.cloudflare.com/mcp | OAuth or scoped Cloudflare API token. | different endpoint |
| 76 | Vercel | `vercel` | P1 | API app | https://vercel.com/docs/rest-api | OAuth; remote MCP clients must be approved by Vercel. | same endpoint |
| 77 | Stripe | `stripe` | P0 | Connector | https://mcp.stripe.com | OAuth or supported Stripe API credentials; scopes determine access. | same endpoint |
| 78 | PayPal | `paypal` | P2 | Connector | https://mcp.paypal.com/http | PayPal OAuth or merchant credentials as documented. | different endpoint |
| 79 | Xero | `xero` | P0 | Built-in | Xero (first-party) | Xero OAuth with appropriate scopes. | absent |
| 80 | QuickBooks Online | `quickbooks-online` | P1 | API app | https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/account | Intuit OAuth; hosted pilot requires invitation, app and IP allowlisting. | absent |
| 81 | Shopify | `shopify` | P1 | API app | https://shopify.dev/docs/api/admin-graphql/latest | Admin API uses Shopify app access scopes and OAuth. | absent |
| 82 | WooCommerce | `woocommerce` | P2 | API app | https://woocommerce.github.io/woocommerce-rest-api-docs/ | WordPress username and Application Password for HTTP. | absent |
| 83 | Square | `square` | P1 | API app | https://developer.squareup.com/reference/square | OAuth; remote clients must be allowlisted. Local server uses a Square access token. | different endpoint |
| 84 | Mailchimp | `mailchimp` | P1 | API app | https://mailchimp.com/developer/marketing/api/root/list | Transactional API key as Bearer token. | absent |
| 85 | Brevo | `brevo` | P1 | Connector | https://mcp.brevo.com/v1/brevo/mcp | Brevo MCP-enabled token as Authorization Bearer. | absent |
| 86 | Klaviyo | `klaviyo` | P2 | Connector | https://mcp.klaviyo.com/mcp | OAuth with dynamic client registration; Owner, Admin or Manager role required. | absent |
| 87 | Google Analytics | `google-analytics` | P1 | Built-in | Google Analytics (first-party) | Google Application Default Credentials; Analytics read-only OAuth scope. | absent |
| 88 | Google Ads | `google-ads` | P1 | API app | https://developers.google.com/google-ads/api/docs/get-started/introduction | Google OAuth and Ads API prerequisites; remote OAuth app when self-hosted. | absent |
| 89 | Meta Ads | `meta-ads` | P1 | Connector | https://mcp.facebook.com/ads | Meta developer app/OAuth, user token or supported employee system-user token; ads_mcp_management plus Ads scopes. | absent |
| 90 | LinkedIn | `linkedin` | P1 | API app | https://learn.microsoft.com/en-us/linkedin/ | LinkedIn OAuth; marketing and enterprise permissions require approval. | absent |
| 91 | n8n | `n8n` | P1 | Connector | https://{n8n-instance}/mcp-server/http | OAuth or instance MCP token; enable instance-level MCP. | absent |
| 92 | Zapier | `zapier` | P1 | Connector | https://mcp.zapier.com/api/v1/connect | Server-specific connection token for custom clients; supported client OAuth paths also exist. | same endpoint |
| 93 | Make | `make` | P1 | Connector | https://mcp.make.com/v2 | OAuth with selected organisation/scopes; API-token route also available. | same endpoint |
| 94 | Brave Search | `brave-search` | P0 | API app | https://api-dashboard.search.brave.com/app/documentation/web-search/get-started | Brave Search API key. | absent |
| 95 | Tavily | `tavily` | P1 | Connector | https://mcp.tavily.com/mcp/ | OAuth or API key; limited keyless access available. | absent |
| 96 | Exa | `exa` | P1 | Connector | https://mcp.exa.ai/mcp | API key or OAuth; limited unauthenticated access available. | same endpoint |
| 97 | Firecrawl | `firecrawl` | P0 | Connector | https://mcp.firecrawl.dev/v2/mcp-oauth | OAuth or API key; limited keyless access available. | different endpoint |
| 98 | Apify | `apify` | P1 | Connector | https://mcp.apify.com | OAuth or Apify API token. | same endpoint |
| 99 | BambooHR | `bamboohr` | P2 | API app | https://documentation.bamboohr.com/docs/getting-started | Developer-portal OAuth app; mcp and entity scopes; existing user permissions apply; no dynamic client registration. | absent |
| 100 | Deel | `deel` | P2 | Connector | https://api.letsdeel.com/mcp | OAuth with dynamic client registration or PAT; API-enabled Deel account. | absent |

## Google Drive, Docs, Sheets and Slides as built

Four built-in rows on the Google Workspace connection, each with its own
capabilities in Personal → Google and its own agent tools
([Google Workspace](../../standards/google-workspace.md#drive-docs-sheets-and-slides)).
Nothing was called with a real Google account: the clients were checked
against Google's documented responses and local stand-ins.

| Service | Capability and scope | Google class | Reads | Writes (each approved) |
| --- | --- | --- | --- | --- |
| Google Drive | `drive.read`: `drive.readonly` | restricted | search, file details, a file's text (PDF and Office included), save a file to send it | none |
| Google Docs | `docs.read`: `documents.readonly`; `docs.write`: `documents` | sensitive | a document's text | create a document, add text to the end |
| Google Sheets | `sheets.read`: `spreadsheets.readonly`; `sheets.write`: `spreadsheets` | sensitive | tabs, a range | add rows, replace a range |
| Google Slides | `slides.read`: `presentations.readonly` | sensitive | each slide's text and speaker notes | none |

They stay off until the operator lists their capabilities in
`NESSIE_GOOGLE_APPROVED_CAPABILITIES`; until then the picker, the four rows
and the tools say they are not available yet. Before that, the UnlikeOtherAI
Google Cloud project enables the Drive, Docs, Sheets and Slides APIs and its
consent screen lists the six scopes for verification; `drive.readonly` also
needs the restricted scope review and CASA assessment the Gmail scopes already
have ([approved capabilities](../../standards/google-workspace.md#approved-capabilities)).

## API apps as built

All seventeen API apps ship; their definitions are files in Nessie's app
manifest, `packages/nessie-apps/apps/`. None was called with a real account.
Every write asks the person each time; a draft creates something the
customer does not see until a person acts in the vendor's own app.

| Service | Sign-in | Connection fields | Reads | Writes |
| --- | --- | --- | --- | --- |
| Brave Search | API key header | none | web, news and image search | none |
| Discord | bot token | none | servers, channels, messages | post a message, with every mention turned off |
| Freshdesk | API key, Basic | subdomain | agent, tickets, conversations, contacts | reply, private note |
| Zendesk | OAuth | subdomain | user, tickets, comments, users, search | comment or internal note |
| Telegram | bot token in the address | none | bot, updates, chat | send a message |
| WordPress.com | WordPress.com OAuth (`posts sites users`) | none | account, sites, posts and pages | draft a post or page (draft); publish a draft (write) |
| WooCommerce | WordPress user name and application password, Basic | store domain, user name | orders, order notes, products, customers | add an order note, private or to the customer |
| Shopify | OAuth with the store's own Dev Dashboard app | store subdomain | store, orders, products, customers (GraphQL, fixed queries) | replace an order's note |
| Square | personal access token | none | locations, payments, orders, customers, invoices | create an order (write); draft an invoice (draft) |
| QuickBooks Online | Intuit OAuth (`com.intuit.quickbooks.accounting`) | company ID | company, any record by query, profit and loss, balance sheet, cash flow | create an invoice (QuickBooks has no drafts) |
| Mailchimp | API key as a bearer token | none | audiences, contacts, contact search, campaigns, campaign results | add a contact, pending or subscribed |
| Vercel | access token | none | user, teams, projects, deployments, build logs | redeploy an existing deployment |
| BambooHR | API key, Basic | company subdomain | company, directory, one employee's fields, time off requests, who is out | none |
| LinkedIn | LinkedIn OAuth, Community Management scopes | none | member, pages they administer, a page's or member's posts | publish a post |
| Twilio | Account SID and Auth Token, Basic | Account SID | messages, calls, phone numbers | send an SMS, place a call from a TwiML address (form bodies) |
| WhatsApp Business | Meta system user access token | phone number ID, WhatsApp Business account ID | the number's details, message templates | send an approved template; send a text inside the 24-hour service window |
| Google Ads | Google OAuth (`adwords`), offline access fixed | manager account ID, optional | accessible accounts, GAQL search | none |

Notes from the vendors' documentation, read on 2026-11-17:

- Mailchimp's documentation now gives one root, `https://api.mailchimp.com/3.0/`,
  for every account, so the address does not depend on the key's data-centre
  suffix.
- Shopify no longer lets a store create an admin-created custom app, so a
  pasted Admin API token is not the way in; a store connects with OAuth through
  an app it creates in the Dev Dashboard until UnlikeOtherAI has one.
- LinkedIn's organisation scopes need LinkedIn's approval of the client (the
  Community Management API). Until then, LinkedIn refuses the sign-in.
- QuickBooks Online answers every request as minor version 75; the company id
  reaches only the sign-in redirect, so the person enters it.
- Google retired Google Ads developer tokens on 9 September 2026 and ignores
  one sent since, so none is sent. The app fixes `access_type=offline` and
  `prompt=consent` on its sign-in; reaching production accounts needs Explorer
  access for the operator's Google Cloud project.
- Twilio reads request bodies only as form fields, so its writes are form
  bodies. The app is the person's own account, apart from the operator account
  behind agent telephone calls and SMS numbers.
- WhatsApp Business uses Graph API v27.0 (4 November 2026). A free-form text is
  delivered only inside the 24-hour window the person's own last message
  opened; templates work at any time. The Clients WhatsApp channel is separate
  and still not available.
- Slack stays a built-in: the agents read what a person's own Slack account
  imported, and post or reply in a thread as the person after they approve the
  exact text (user scope `chat:write`, which the Slack app registration must
  list before the operator sets `NESSIE_SLACK_POSTING_ENABLED`; see
  [Posting to Slack](../../standards/comms-connector.md#posting-to-slack)).
