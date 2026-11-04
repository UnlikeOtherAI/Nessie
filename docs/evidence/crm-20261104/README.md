# Customer services and outreach evidence

The [manifest](manifest.json) enumerates 124 visibly changed page/state/device
pairs and the 142 PNG files they use. It records the image dimensions, SHA-256
checksums and checksums of the final changed admin source. The PR embeds each
pair directly, with Before on the left and After on the right.

## Source and capture method

- Before is the actual `7b625d4d134489e5dc5352bdcea353af9c6fd852` source,
  installed in a separate baseline worktree. Its product components were not edited.
- Final is the implementation in the commit containing this manifest. The
  screenshots use the Nessie theme, English (UK), London timezone and headless Chrome.
- Services and existing entry-point comparisons use 1280 × 800 and 390 × 844.
  The outreach and MCP permission fixtures use 1280 × 900 and 390 × 900. Every actual Before/After
  image pair has identical dimensions, controlled data, clock and theme.
- Channel, website chat, Inbox and contact-list comparisons load the actual
  application. Setup-guide and CRM-history comparisons mount the actual base
  and final components inside the same Clients shell and providers.
- API responses and external providers are fixtures. The comparison uses the
  same synthetic people, lists, consent and channel state on both revisions.
  New pages and states are explicitly marked as having no prior equivalent.
- The local browser suites are
  [customer services](../../../admin/e2e/clients-services/run.mjs) and
  [outreach](../../../admin/e2e/outreach/run.mjs). The extra entry-point captures
  cover setup guidance, CRM history, the list action and WhatsApp template status.

Only changed UI is included. Separate captures of unchanged navigation and
duplicate setup/history fixtures are omitted from the manifest.

## Acceptance and verification

The [MCP and photo report](mcp-and-photo.md) records the normally paired HTTP
client, ordinary UI readback and the live Full Send source-disclosure refusal.
The photo-to-CRM criterion remains open.
The follow-up [Maxis vision report](strata-vision.md) records the disabled
Strata encoder, its repair and successful real API/browser image reads.

The separate [hands-on report](hands-on.md) records ordinary UI use against the
real API, PostgreSQL, embedded worker and TLS mail server: two personalized
messages and an Inbox reply were delivered and read back over IMAP. It names
the exact revisions and controlled provider boundary. The final DeepCRM-backed
journey remains open: the user's signed-in Full Send check rendered
the older CRM screens and had no Outreach entry. These screenshots do not close
that acceptance gap.

| Capability | Home and in-context entry point | Verification |
| --- | --- | --- |
| Typed customer service | Services on a channel or website chat; request line under the customer message links to agent activity | PostgreSQL writer/request/run tests; channel and Inbox browser journey |
| Confined execution | Separate `clients.service` run; channel manager grants its named capability | Named account/calendar and origin refusals; stalled inference abort; takeover retains original deadline |
| Batch outreach | Clients → Outreach → Batches; list action, conversation origin and CRM history | Team-scoped API/worker gates; review, delivery and replacement-review journeys |
| Reviewed Send | Batch review dialog and outreach approval card | Same-manager second review changes generation; old tab and delayed effect cannot admit different wording |
| Reusable wording | Outreach → Templates; Insert template in the reply composer | Reader/editor/translation/submission journeys; unresolved fields block Send after reload |
| Delivery concurrency | Batch delivery and recipient report | Two OS sender processes overlap on Postgres; each recipient creates one message |

Focused Turbo gates passed with a migrated, dedicated PostgreSQL database and
`DATABASE_URL`/`TZ=UTC` exported. The schemas, db, runtime, team-admin, API,
worker and admin gates cover the relevant contracts; no database tests skipped.
The combined services, outreach and alerts run after integration completed
53 tasks, including the service-health tenant/team regression. Focused typecheck completed 39 tasks;
root lint, all seven translation catalogs and the four local disclosure UI
tests passed. Both browser journeys passed at desktop and phone widths.

The composer journey also inserts three templates with 42 unresolved fields
and immediately reloads. The complete draft returns and Send stays disabled;
no reply is posted. A local draft-hook check covers page-hide persistence
inside the debounce window without a server write. These checks caught and
fixed the aggregate-field restore limit and the missing document-hide flush.

An independent visual reviewer inspected every captured state and the final
replacement images. The review led to phone field/table fixes, expanded review
wording, explicit resolved-approval status and guarded template insertion.
The four MCP permission comparisons also passed review: preparing templates,
services and batches is distinct from sending reviewed batches; customer sending
remains unchecked in consent and ungranted on the program detail page.

The browser/database runs used Minis and its prepared isolated database.
Initial compilation used the permitted Minis fallback while Maxis was occupied
and its separate verification checkout was still installing dependencies.
Any additional Maxis results are recorded in the PR's Testing section.
No local native build or install was run. GitHub reports the required CI checks
for the final revision separately.

## Limits

These fixtures prove rendering and client contracts; the PostgreSQL suites prove
server admission, isolation, claims and settlement. They do not claim production
deployment, live calendar mutation, paid/customer delivery or a live Meta approval.
WhatsApp template preparation and approval status are implemented. WhatsApp
message transport remains the separate future channel integration specified in
the [completed plan](../../done/2026-11-03-outreach-batches-and-templates.md).

The implemented contracts are [customer services](../../standards/clients-services.md)
and [outreach](../../standards/outreach.md); the focused commands are in
[Customer services and outreach gates](../../testing/focused-gates/customer-services-and-outreach.md).
