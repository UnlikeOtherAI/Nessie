# Full Send photo acceptance — pre-deployment evidence, 5 November 2026

At this pre-deployment checkpoint, the live photo-to-CRM save is pending. No
opening hours have been saved by this run. The final criterion is a persisted
native DeepCRM record read back through MCP and the ordinary Full Send record
page. The final PR and delivery report record the subsequent live outcome.

## Input and live refusal

The public [opening-times sign](https://buysigns.co.uk/products/opening-times-vinyl)
is a stock example, not evidence of a real café's hours. The labelled target is
`Falkirk opening-hours photo test — 4 Nov 2026`. The downloaded photograph's
SHA-256 is `6aae30783c46fce4cbfd89c8f0ff39e552902c67221c8b0e514d6ed440374941`.
Independently read values are Monday–Friday 08:00–17:00, Saturday 09:00–16:00
and Sunday closed; these values were not supplied in the agent prompt.

The normally signed-in integrated browser used Full Send. On production
worker source `09b54cba9a426a2b519fe3da4b61764b241fcc28`, the ordinary Model
picker refreshed the existing Qwen choice. The 07:51 retry in the original
[photo conversation](https://unlikeotherai.nessie.works/fullsend/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/2b5291c5-244d-49d9-9eda-eb5bfd05f202)
again refused source delivery before inference. Run
`7b11b832-1353-48a5-9fcf-f06c6406f2c1` retained the earlier refusal's unknown
private-source author.

Read-only evidence from the first photo run shows that its admitted human
turn initially had the known author, then the run acquired an unknown author
while preparing the file. `attachment-read-access.ts` unconditionally marked
private message attachments unknown. The change retains the message's real
author and inherited lineage. A separate exact, source-free server refusal
key can no longer perpetuate the old stamp through transcript text. Neither
change relaxes the local recipient predicate for untraceable or third-party
private material.

## Installed inference connection

Strata on Maxis reports its existing Qwen model loaded, with its image encoder
enabled and available. The earlier direct photo/API and browser-chat results
are recorded in [Strata vision](../crm-20261104/strata-vision.md); they do not
establish a CRM save.

Maxis still had the October executor package and advertised text-only model
capabilities. Its existing executor was updated from the official signed
`executor-edge` MSI published by the successful Windows Edge workflow for
`30e568ada6dc66af3de0c80f15f3174b7816a94d`. The exact installer was 49,545,216
bytes, SHA-256 `1327e74e58ac8a56bbd904421966ec1507ba3f3636292df933ab433c8df95186`.
The adjacent published checksum matched. Authenticode was Valid, the
UnlikeOtherAI legal publisher and profile-specific EKU matched, a timestamp
was present, and SignTool `/pa /all /tw` passed. Installation exited 0 and the
executor service was confirmed running after restart.

The existing owner endpoint manifest now explicitly declares vision. The
installed CLI reports completion, tools, thinking and vision, context 262144
and output ceiling 8192. Its consent digest is
`feb808e376987338abc1129251ec5eaa8178b7091952e4c020efbd45c93656d6`.
The same Qwen model was selected through the ordinary Full Send picker after
the heartbeat. No cloud route, broader machine share or privacy bypass was
used.

## Other live UI findings

Clients → Businesses successfully listed the native company record and opened
the normal Add business form. The form was closed without creating a record.
Clients → Locations reported an unconfigured profile and simultaneously
claimed no locations existed; its copy pointed to a removed setup screen.
These are separate UI review findings. The primary photo example can use a
standard business with a typed hours field, without installing the larger
optional location/profile model.

The source, SDK/PostgreSQL and browser-fixture checks in this branch are
separate from the still-pending live save. Maxis remained busy (a later sample
had 12,133 MB available RAM and 47% CPU), so focused development checks used
the permitted local Minis fallback. No new native build is claimed here;
the installed executor was an existing verified release.

## Integrated checks before create-recovery changes

Windows Minis passed the focused Turbo run on integration source
`23527633075a18dc95a98c59f2a4252b73115f6e`, using the dedicated migrated
`nessie_photo_crm_20261105` PostgreSQL database and concurrency two. The only
subsequent change during this run, `2b0f3b40b3`, wrapped a browser-fixture line
to satisfy lint; it did not change the exercised worker/API inputs.

All 43 Turbo tasks passed. The schema management gate passed 2 tests, worker
management 47, local-inference/source lifecycle 73, public CRM MCP 10 and API
management 11. Each gate reported zero failures and zero skipped tests; some
MCP cases intentionally occur in both focused API commands. Worker compilation
also passed. The actual MCP SDK/PostgreSQL tests control the native provider;
they do not establish production DeepCRM persistence or live photo inference.

Create-attempt recovery, later review fixes, final typechecks and the live
Full Send save require their own later evidence. This checkpoint does not
claim them.
