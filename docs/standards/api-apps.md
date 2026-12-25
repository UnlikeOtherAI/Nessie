# API apps

First-party in-process REST tools for services w/o usable MCP; reviewed in-repo definitions (never via catalogue feed).

Shipped (stand-in + docs verified, not live accounts): `brave-search`, `discord`, `freshdesk`, `zendesk`, `telegram`, `wordpress`, `woocommerce`, `shopify`, `square`, `quickbooks-online`, `mailchimp`, `vercel`, `bamboohr`, `linkedin`, `twilio`, `whatsapp-business`, `google-ads`.

## The definition

`packages/nessie-apps/apps/<slug>.json`. Closed `ApiAppDefinitionSchema` (`packages/api-apps/src/definition.ts`), parsed on load (fails tests + `scripts/verify-definitions.mjs`). Call & JSON Schemas derive from same input (`operationInputSchema`, `operationJsonSchema`).

| Key | Contract |
| --- | --- |
| Identity | `slug`, fixed `catalogId`, `name`, `vendor`, `website`, `documentation`, `categories`, store copy |
| `auth` (`packages/api-apps/src/auth.ts`) | `api_key` (header+prefix, e.g. Discord `Authorization: Bot <token>`); `bearer`; `basic` (1 credential half, other fixed e.g. Freshdesk `X` or required `username`/`account_email`/`account_id` field e.g. WooCommerce/Twilio; `removeSpaces: true` strips display spaces; `:` in username refused); `path_token` (`/<segmentPrefix><credential>`, e.g. Telegram `/bot<token>/<method>`); `oauth2` (auth/token URLs, scopes, `clientSource: 'operator_or_instance'`, optional `authorizationParams`; forbids client id/secret) |
| `connectionFields` | Extra user-supplied destination/account fields (below) |
| `baseUrl` | HTTPS origin + optional path prefix; no creds/query/fragment/trailing slash; host templates allowed (`https://{subdomain}.freshdesk.com/api/v2`) |
| `headers` / `fieldHeaders` | Fixed headers (e.g. Discord `User-Agent`) / optional header-kind field headers (e.g. Google Ads `login-customer-id`). Neither overrides credential, `Host`, or earlier fixed header |
| `operations` | `name`, `title`, `description` (model-facing: behavior/args only), `effect`, method, path template, strict `input` (`path`/`query`/`body`). `{placeholder}` = whole segment bound to required path input or segment-kind field (e.g. WhatsApp `/{phoneNumberId}/messages`; collision refused). No body on `GET`/`DELETE`. Body dot paths allow capitals (`ticket.comment.body`, `CustomerRef.value`, no overlap). Query `param` maps vendor key (`teamId`). Types: `string` (maxLen, pattern/enum), `integer`/`number` (range), `boolean`, body-only `array`. `bodyFormat: 'form'` = urlencoded top-level scalars (Twilio) |
| `fixed` / `check` | Immutable values (below) / probe read op + args |

### Fixed values

`fixed.query` & `fixed.body` (dot paths): scalar or ≤20 scalars (Discord `allowed_mentions.parse: []`, WordPress `status: 'draft'`, QuickBooks `minorversion: 75`, Vercel `follow: 0`, LinkedIn distribution, Shopify full GraphQL query/mutation w/ `variables.*` inputs only). No collision/overlap w/ inputs; no `fixed.body` on `GET`/`DELETE`. Hidden from schema, rejected if supplied, applied after inputs.

### Listed objects

Body `array` of objects: `items: { type: 'object', properties, fixed }` (scalars/bools, optional dot paths, per-element `fixed` e.g. QuickBooks `DetailType: 'SalesItemLineDetail'`, Square `request_type: 'BALANCE'`). Max nesting = 2 (one inner list of scalars or flat objects w/ `fixed`, e.g. WhatsApp template components/params `type: 'text'`). No field/fixed collision; strict schemas.

## Transport and registry

`{ transport: 'first_party', provider: 'api', definition: '<slug>', app: <definition> }` (deploy sync only; `docs/standards/mcp-connectors.md` refusals apply). Sole reader: `firstPartySourceOf` (`packages/mcp-manage/src/first-party-providers.ts`) — `api` carries valid matching definition; others carry none; invalid rows never exposed. Registry class: `{ provider: 'api', definition, effect }` + explicit-grant marker; probe calls `check`.

## The executor

`packages/mcp-manage/src/providers/api-app.ts` via `readProviderJson` (`providers/first-party-http.ts`): strict-parses args; re-validates sealed envelope vs `connectionFields` (mismatch → reconnect, sends nothing); `encodeURIComponent` per path segment (`.`/`..`/empty or origin/path mismatch refused); places body dot paths; `pinnedFetch` (no redirect, 30s, 2 MiB, fresh pinned DNS/call); places credential last (`path_token` keeps `:`; cred URL never leaves call — absent from outputs/errors/logs/usage/run records); `401` → `McpAuthError`, `403`/`429` stay typed; empty 2xx (e.g. LinkedIn `201`) → `null`. Worker runs inside `buildMcpToolset` (`worker/src/run/mcp-first-party.ts`), keeping usage, fresh grant check, `recordMcpDisclosure`.

## Connection fields

`ConnectionFieldSchema` (`packages/schemas/src/connection-fields.ts`): `key`, `kind`, `pattern`, example. 15 kinds: `subdomain` (first host label before ≥2 literal labels), `host`/`store_domain` (whole host), `server_url` (origin), `mcp_url` (whole URL), `company_id`/`account_id`/`phone_number_id`/`server_name`/`database_name`/`schema_name` (single path segment; `company_id` = `[A-Za-z0-9_-]`, `*_name` add `.`/`$` no leading dot; QuickBooks `https://quickbooks.api.intuit.com/v3/company/{companyId}`), `manager_account_id` (field header, no hyphens), `account_email`/`database`/`username` (never in URL; `username` keeps case, forbids `:`/ctrl chars). UI copy: `apps:fields.<kind>` (all admin langs).

Shared w/ Odoo (`ODOO_CONNECTION_FIELDS`, `{baseUrl}`) in `packages/mcp-manage/src/connection-fields.ts`:
- `admitConnectionFields` validates, forbids unknown keys, fills URLs, runs `assertMcpUrlSafe`; rejects w/ `CONNECTION_FIELDS_INVALID` + field + reason (`required`|`invalid`|`unknown`|`unreachable`), never value.
- Sealed `{ ...values, apiKey }` per placement (personal, shared default, personal override); key w/o fields refused.
- Carried on `POST /api/v1/integrations/mcp/instances/:id/secret`, `POST /api/v1/integrations/agent-app-connection-requests/:id/secret`, connection-card handoff; rendered via `ConnectionFieldInputs` (`AppSummaryRecord.connectionFields` + card candidates).

## OAuth sign-in

`oauth-connection-destination.ts`: `startOAuth` fills URLs from attempt `connectionFields` → own OAuth client fields → current credential envelope (reconnect); validates, stores in state, seals w/ token bundle, preserves on refresh. `fixedAuthorizationParams` read from reviewed definition (never stored row), set after flow params (Google Ads `access_type=offline`, `prompt=consent`; apps w/ fields forbid queries on filled auth URL). Forbidden keys (`OAUTH_FLOW_PARAMETERS`): `response_type`, `client_id`, `redirect_uri`, `state`, `scope`, `code_challenge`, `code_challenge_method`, `resource`, `nonce`. Operator client keyed by template origin in `NESSIE_MCP_OAUTH_CLIENTS` (e.g. `https://{subdomain}.zendesk.com`); fallback = `AppOwnClientForm` + `storeOwnOAuthClient` ([MCP connectors](mcp-connectors.md)), sealed to those fields.

## Effects and approval

Effects: `read`, `draft`, `write` (only API apps allow `write`; Xero/Odoo/GA refuse in `firstPartyToolClass` & `firstPartyToolClassFromMetadata`). `write` always asks human approval (`worker/src/run/execute/tool-standing-consent.ts`, structural `firstPartyWrite` flag); policy denial still denies; non-suspendable nested call refused; approval runs once.

## Manifest and listing

`packages/nessie-apps/apps/<slug>.json` as `{ catalogId, slug, kind: "api", definition }` (docs/standards/app-store.md). `pnpm --filter @nessie/api sync:apps` (`syncNessieApps`) writes row w/ `trustLevel: 'nessie'`, `contentOrigin: 'nessie'`, `nessieAppKind: 'api'`, inline definition (sole writer: `assertUserAuthoredMcpTransportSafe`). `path_token` → `bearer` row; slug collision → `nessie-<slug>`. Only `api_key` allows shared keys (`isValidatedMcpApiKeyAuth`; `basic`/`path_token` personal). Listed in **Public store** & **Verified by Nessie › Every app Nessie supports**.

## Verification

- `@nessie/api-apps` `test`: `engine-extensions.test.ts`.
- `@nessie/nessie-apps` `test`: `api-definitions.test.ts`, `messaging-ads-definitions.test.ts`.
- `@nessie/schemas` `test`: `connection-fields.test.ts`.
- `@nessie/mcp-manage` `test:official-connectors`: `api-app-connections.test.ts`, `api-app-services.test.ts`, `api-app-engine-extensions.test.ts`, `api-app-credential-leak.test.ts`, `connection-fields.test.ts`, `api-app-oauth.test.ts`, `api-app-messaging-ads.test.ts`.
- `@nessie/worker` `test:unit`: `mcp-api-app.test.ts`, `execute/api-app-write-approval.test.ts`.
- `@nessie/admin` headless `test:e2e:verified-connectors` (WooCommerce username, QuickBooks company id, bad value refusal).
- `@nessie/api` `test:official-connectors` (`DATABASE_URL`): `api-apps-store-postgres.test.ts`.

## Google Ads: no developer token

Sunset 9 September 2026 (`https://developers.google.com/google-ads/api/docs/api-policy/developer-token`): sends none. Needs only Google OAuth client (`NESSIE_MCP_OAUTH_CLIENTS` for `https://oauth2.googleapis.com` or user client), `adwords` scope, and Cloud project access level (Test → Explorer+, `https://developers.google.com/google-ads/api/docs/api-policy/access-levels`).

## Not built yet

Post-sign-in resource picker (like Xero orgs); removing legacy tool-bundle HTTP path (`packages/connectors`, `worker/src/run/tool-http.ts`, `planToolDispatch`).
