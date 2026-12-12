# MCP and public-photo walkthrough, 4 November 2026

The normally paired MCP client can create and edit message templates, and the
ordinary UI reads the same saved records. The photo-to-CRM acceptance remains
open: the signed-in Full Send Personal Assistant refuses source disclosure
before inference. No café opening hours were inferred or saved.

## Real HTTP MCP and UI

Windows 11 Minis ran source `07b001d891932c306d6a725a64d39e3be0593ff0`,
with the subsequent seven-locale permission descriptions through Vite HMR.
The actual API used 5494, Vite 5495 and migrated PostgreSQL database
`nessie_crm_mcp_manual_20261104`. Both health responses were checked, including
the Vite client. Chrome was headless at 1280 × 900, English UK, London timezone.

A synthetic local owner signed in through the ordinary UI, opened the normal
program approval screen and granted Clients read/write, leaving customer
sending off. The SDK redeemed that device grant and connected using
`StreamableHTTPClientTransport` to the real `/mcp` HTTP endpoint. Credentials
stayed in memory. No browser response fixture, UOA identity fabrication,
DeepCRM override or customer delivery was used. The startup model stub does
not establish agent inference acceptance.

| Action | Observed result |
| --- | --- |
| Initialize and `tools/list` | 108 tools, including the 24 new outreach/template/service tools. |
| Template create/list/get | Saved template `f6214a80-94f7-4bab-be94-649590008183` with a custom `opening_time` field. |
| Variant save and template update | Changed email wording, added WhatsApp draft wording, and renamed the template to `Falkirk MCP wording readback`. MCP readback retained the changes. |
| Clients → Outreach → Templates → saved template → reload | The ordinary page displayed the same name, email subject/body, WhatsApp draft and custom field. |
| Outreach settings get/update/get | Maximum recipients changed from 500 to 100 and read back as 100. |
| Outreach list | Empty team result, with normal pagination metadata. |
| Send and Resume without `clients_send` | Both returned the named missing-scope refusal; nothing was sent. |
| Translate a variant without team policy | `OUTREACH_TRANSLATION_UNAVAILABLE`; no translation saved. |
| Submit a WhatsApp variant without a provider | `OUTREACH_WHATSAPP_UNAVAILABLE`; nothing submitted. |
| Dashboard → Add channel → Website chat → Create | Created `MCP service verification chat`, endpoint `b9430c8f-7b2e-4e0c-bff8-7273aa9935d1`; MCP channel discovery found it. |
| Service list → save browser service without a connection → list | `NO_TEAM_BROWSER`; the service list stayed empty. Defining a service did not create a browser grant. |

The real HTTP walkthrough does not claim a successful batch send or service
execution. The SDK/PostgreSQL gate separately exercised canonical batch
creation, review, admission, recipients, service save/pause/remove and team
isolation with controlled upstream CRM/translation/pricing ports. The focused
API gates passed: Outreach 31, MCP OAuth 62 and Services 5; none skipped.
Maxis passed API typecheck (75 Turbo tasks) and root lint for this source.
All required GitHub checks for `07b001d` passed. These results supplement the
hands-on acceptance and do not close its missing provider paths.

## Public photo and Strata

Google Images was opened in the integrated browser, as requested. The selected
[opening-times vinyl product photo](https://buysigns.co.uk/products/opening-times-vinyl)
was downloaded from the observed
[image](https://buysigns.co.uk/cdn/shop/files/option2.jpg?v=1792673122).
Its independently read values are Monday–Friday 08:00–17:00, Saturday
09:00–16:00 and Sunday closed. It identifies no real café, so the task named
the clearly labelled `Falkirk opening-hours photo test — 4 Nov 2026`.

The photo was attached through the normal conversation composer, and the
prompt asked the Personal Assistant to save structured CRM hours and read the
record back. The prompt did not contain the extracted hours.

The existing selected route was retained: Nessie Personal Assistant → paired
Maxis computer → Strata OpenAI-compatible endpoint →
`qwen3.8-flash-next-gsq-rco-iq3_s`. A read-only request on Maxis to
`127.0.0.1:8080/v1/models` confirmed that exact served model. This proves
endpoint availability, not successful image inference or vision support.

The first attempt reported that the original local model authority could not
be verified. The normal Settings → Model → Choose again action refreshed the
existing choice, and the header showed Local model online. A retry then said:
“This request includes sources your computer is not currently allowed to
receive.” The notice explicitly said no request was sent to the local model.

A new conversation containing only the public photo and test prompt produced
the same refusal. Computers → Maxis showed an expired/missing ownership
confirmation. Refreshing that existing proof through `Confirm it’s mine`
cleared its warning; another photo-task retry still refused source disclosure.
No provider switch, broader computer share or privacy-gate bypass was applied.

The retained conversations are
[`a18e8aea`](https://unlikeotherai.nessie.works/fullsend/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/a18e8aea-8a1f-44a6-8f9b-63745f785b54)
and
[`2b5291c5`](https://unlikeotherai.nessie.works/fullsend/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/2b5291c5-244d-49d9-9eda-eb5bfd05f202).
The latter retry is failed run `676d623a-b934-4543-b1a0-5e33da222ef0`.
Read-only host inspection established the deployed worker revision as
`aee5eab284a9745b0c3644d2931011f6c865c20c`, distinct from this branch.
Its retained authority names the same requester and model-host custodian;
the selected team matches the channel project's owning team. Both retained
run contexts include private-source lineage with a null author for the PA
conversation, which the local-recipient predicate refuses. On the retry, the
earlier refusal message is one such source. The first attempt's null lineage
is on an aggregate run receipt; its originating admission still needs tracing.

The acceptance criterion stays open until an actual agent image read, native
DeepCRM write, MCP readback and ordinary Businesses/Locations UI inspection
all show the expected structured hours.
