# Hands-on CRM, outreach and reply verification

## Outcome and remaining acceptance

A person can create reusable wording, provide batch-specific values, review and
send a batch, follow its delivered message into the Inbox, and reply with a
template through the real local application. The worker delivered two messages
and one reply to a real isolated TLS mail server; IMAP readback confirmed the
recipient and personalized body of each message.

This is partial acceptance. The final DeepCRM-backed journey still needs a
UOA-linked environment running this branch. Main retired HubSpot CRM storage
while this walkthrough was in progress. The earlier controlled HubSpot
transport does not verify that replacement. Live calendar/service execution,
Meta approval and WhatsApp delivery are also unclaimed.

## Environment and revision

- Windows 11 Minis; interactive headless Chrome driven through Playwright.
- Actual Vite admin on 5495, API on 5494, authentication, migrated PostgreSQL
  database `nessie_crm_hands_on_20261104`, embedded worker and outbox.
- Desktop 1280 × 900 and phone 390 × 900, English (UK), London timezone.
- Final local runtime: `465bb8573441d353939eaeaae11e7d4191c5b140`;
  phone layout: `60394ca4c6ca3e326ca885f23fb48929e5e2d34e` via Vite.
- The CRM provider boundary alone used controlled outbound HubSpot responses.
  SMTP/IMAP used an isolated GreenMail server with TLS and synthetic addresses.
  No customer received a message. A synthetic Google account tested service
  configuration only; it had no usable calendar credentials.
- The branch then integrated main's sole-DeepCRM contract at
  `1bd1fc4baa81cb4825f680e6c7d98d9d04b2374c`. The local walkthrough above
  predates that integration.

The browser/API response fixtures used for the paired screenshots are separate
from this real API/database/mail walkthrough.

## Actions and observed results

| Flow through the ordinary interface | Result |
| --- | --- |
| Bootstrap owner → Clients → trial → customer setup | Normal first-time entry worked. The CRM transport in this earlier run was controlled HubSpot, now retired. |
| Outreach → Templates → New template | Empty name produced Required. Saved `Saturday opening update` with custom `opening_time`; reload retained the subject and body. |
| Connect a shared mailbox → add email channel → activate sending | Actual TLS mailbox connection and channel form worked. The mailbox prerequisite was connected through the supported API; channel enrollment and handover used the UI. |
| People → create `Saturday notices` → add Jana and Petr | The actual list contained both synthetic people. |
| List menu → Message this list → create draft → Review | Missing field values initially excluded both recipients. This exposed the absent batch-field editor. |
| Enter `opening_time = 09:00` → reload → Review again | Value persisted. A real overlapping-render preparation error was reproduced, fixed and retried on the same batch; review recovered with two recipients and exact personalized text. |
| Review → Send → delivery report | Sent 2, failed 0, unknown 0. IMAP contained `Hi Jana, we open at 09:00 on Saturday.` and the corresponding Petr wording. Settlement now refreshes each recipient row. |
| Recipient row → conversation | Opened the actual Inbox conversation with its `Sent in: Saturday email notice` link. |
| Incoming reply over SMTP → mailbox ingestion → Insert template | Reply appeared in the same conversation. Immediate reload restored the complete template body and its unresolved-field guard; Send remained disabled. |
| Fill reply fields → Send | The Czech reply `Dobrý den Jano, ano, tuto sobotu otevíráme v 09:00.` reached the isolated mailbox and was read back over IMAP. |
| Channel → Services → Add, edit, pause, reload and resume | Empty form showed field/procedure/origin errors. Missing team browser was refused. A calendar configuration saved, renamed, paused across reload and resumed. No external service operation was executed. |
| Phone → new batch → enter `10:00` → reload → Review | The real routed page exposed an unreachable footer. After the frame fix, Review was reachable and explained that both people had been messaged within 24 hours; Send was disabled. The deliberately unsent test draft was cancelled through its ordinary menu. |

The sent batch is `7204b202-f78a-4025-9f52-7efa4a9a273b`. The separate phone
draft is `33698e7d-37ec-4b2f-8d57-484c2b72f102`; it was never sent. No stuck
record was removed or edited to make the walkthrough pass.

## Signed-in Full Send check

On 4 November 2026 the user opened a signed-in Full Send session at
`https://unlikeotherai.nessie.works`. Through the regular navigation, Clients
opened its dashboard and People opened an empty contact directory. The free
Clients trial was started; no paid plan was selected. A full reload still
rendered the older three-step setup, `Records: Nessie`, the HubSpot option and
no Outreach menu.

This confirms access to that team, not the branch's final behavior. Its deployed
source revision was not established. No contacts or messages were added to the
older CRM store, and no production credentials were copied into the local test
environment. The final DeepCRM → list → outreach walkthrough remains open.
