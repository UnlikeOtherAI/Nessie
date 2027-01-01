---
name: nessie-clients-comms-crm
description: >-
  Nessie Clients channels (Meta/Facebook/Instagram/WhatsApp, website chat),
  customer services & records, contact lists, newsletters, outreach, Outbox &
  tracking, contact forms, agent email & connected mailboxes, DeepCRM, HubSpot,
  Xero & CFO/Finance, travel/Odoo/GA connectors, voice/telephone/SMS, calls &
  ringing, message reply threads & webhooks, Web Push & user alerts, and
  Advertising Agent. Use before editing Clients, Mail, CRM, Finance, Comms,
  Voice, Calls, Threads, or Alerts.
---

# Nessie Clients, Comms, Mail, CRM, Finance & Voice

## Clients channels, outreach, Outbox & CRM

- **Native app parity (mandatory):** Every user-visible web change in Clients (`/comms*`, `/mail*`, `/calendar`, `/compose/clients-*`) or Channels (`/channels*`, `/threads`, `/unread-messages`, `/alerts`) must be reflected in the native apps in the same PR — update `mobile/modules/nessie-chat/ios/Clients/` (`ClientsRoute.swift`, `ClientsPage.swift`, `Clients*.swift`), `mobile/modules/nessie-chat/ios/` Channels views, `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/`, and `admin/src/navigation/native-clients-routes.ts`, and verify against [iOS Clients verification](../../../docs/testing/ios-clients-native.md).

- **Meta channels (Facebook Page, Instagram, WhatsApp):** Official Meta API only; one sealed token per Page, one owning org per account (DB index), verify webhook before queueing, mark sends `dispatching` before calling Meta and never resend uncertain outcomes; agents answer only on channels they were added to within 24h. Read [Clients Meta channels](../../../docs/standards/clients-meta-channels.md).
- **Website chat:** Public `web` endpoint; visitor wakes hold only Clients reply tools and read only the named folders; `Allowed websites` locks browsers only, rate limits bound all other callers. Read [website chat overview](../../../docs/plans/2026-10-16-website-chat/overview.md) and [translation checks](../../../docs/testing/website-chat-translations.md).
- **Nessie Support:** A person's sent report reaches the support team's `nessie` channel through their private Nessie Support DM; only people answer, as Nessie Support, and the reporter enters the CRM as whoever first answered. Read [Nessie Support](../../../docs/standards/nessie-support.md).
- **Customer services & records:** Customer messages drive real work only as typed requests in a separate confined run ([customer services](../../../docs/standards/clients-services.md)); outcomes/notes/returns/alerts use the closed `clients_record` form, stage/next-step only on human Approve ([customer-run records](../../../docs/standards/clients-records.md)).
- **Identities, CRM & contact lists:**
  - DeepCRM is the sole CRM store, linked automatically to the selected UOA team; every call acts for one person, projected from `tools/list` `_meta` classes, `input_required` renders an approval card continuing as presser. Read [DeepCRM](../../../docs/standards/deepcrm.md), [Clients CRM records](../../../docs/standards/clients-crm-records.md), [photo acceptance](../../../docs/testing/clients-mcp-photo.md), [record watches](../../../docs/standards/crm-record-watches.md), and [watch verification](../../../docs/testing/crm-record-watches.md).
  - Sender identities & suggestions: [contact identities](../../../docs/standards/comms-contacts.md), [message CRM suggestions](../../../docs/standards/clients-crm-message-suggestions.md), [client next steps](../../../docs/standards/client-next-steps.md).
  - Contact lists (staged table, bounded pages, single-import Mailchimp/LinkedIn tokens erased on finish): [contact lists](../../../docs/standards/comms-contact-lists.md).
  - HubSpot is an agent connector only (never CRM storage): [HubSpot](../../../docs/hubspot-sync.md) and [verification](../../../docs/testing/hubspot-sync.md).
- **Newsletters, outreach, Outbox & contact forms:**
  - Newsletter (one email once to one list via team mailbox): [newsletter](../../../docs/standards/newsletter.md).
  - Outreach batch (approved once, one message per recipient, never resend unknown outcome; `test:e2e:outreach`): [outreach](../../../docs/standards/outreach.md) (including [internal management tools](../../../docs/standards/outreach.md#internal-management-tools)).
  - Outbox (preparing sends nothing; only a person's Send/schedule sends; tracking tools require `clients_read`/`clients_write` + team mgmt/revision checks; disabling retires pixels and deletes opens): [Clients Outbox](../../../docs/standards/clients-outbox.md) and [tracking](../../../docs/standards/clients-outbox.md#tracking-outbox-email).
  - Contact forms (list requires consent): [contact forms](../../../docs/standards/contact-forms.md).
  - Approximate location and IP address of submissions and signups (both off by default): [form location](../../../docs/standards/public-form-location.md).

## Email, connected mailboxes & individual comms

- **Agent email:** An agent's mailbox is its own store; read [agent email](../../../docs/standards/agent-email.md) and [agent email subscribers](../../../docs/standards/agent-email-subscribers.md).
- **Connected mailboxes:** Separate access/effective-user decisions, pinned send authority, content-free review doorways: read [connected mailboxes](../../../docs/standards/connected-mailboxes.md), [unattended mail outcomes](../../../docs/standards/connected-mailboxes.md#unattended-mail-outcomes-and-read-disposition), [reading/formatting/received files](../../../docs/standards/connected-mailboxes.md#reading-formatting-and-received-files) (`test:e2e:mail-reader`), and [mail setup controls](../../../docs/standards/connected-mailboxes/incoming-mail.md#setup-tools-and-verification) (Google email onboarding gates: [browser suites](../../../docs/testing/browser-suites.md)).
- **Email replies, triggers, signatures & media:**
  - Reply all & compose-card continuity: [Reply all](../../../docs/testing/mail-reply-all.md).
  - Owner-scoped private PA auto-replies (`email_trigger_reply`): [email trigger replies](../../../docs/standards/email-trigger-replies.md).
  - Common Email received triggers: [email triggers](../../../docs/standards/email-triggers.md).
  - Email and Slack arrival watches (keyed sender digests, Slack arrival events): [arrival watches](../../../docs/standards/arrival-watches.md).
  - Outbound signatures, composer & media: [email signatures](../../../docs/standards/email-signatures.md), [email composer](../../../docs/standards/email-composer.md), [email media](../../../docs/standards/email-media.md).
- **Individual Communications Connector:** Per-user OAuth into `CommsEvent` via `@nessie/comms-connect` (no reasoning logic in connector): read [comms connector](../../../docs/standards/comms-connector.md).

## Finance, CFO, Xero & data/marketing connectors

- **Finance & CFO:** Editable financial guidance (CFO asks drafts or full, verifies rules/math, auth is human handoff, payments need consent): read [financial guidance](../../../docs/standards/financial-guidance.md), [finance plan](../../../docs/plans/2026-10-05-finance-agent/overview.md), [Clients–Finance focused catalog](../../../docs/testing/focused-gates/clients-finance.md), [Finance cash-book roles](../../../docs/standards/finance-capabilities.md#cash-book-roles), and [Finance MCP](../../../docs/testing/finance-mcp.md).
- **Xero:** First-party connector; named draft tools keep draft semantics; common sender validates targets/tenant without blanket financial-effect block: read [Xero](../../../docs/standards/xero.md).
- **Travel, Odoo/GA & Advertising:** Flight search/web pictures follow [travel search](../../../docs/standards/travel-search.md); Odoo & Google Analytics follow [official data connectors](../../../docs/standards/official-data-connectors.md); Advertising Agent & AdGoes MCP follow [advertising agent](../../../docs/testing/advertising-agent.md).

## Voice, telephone, SMS, calls, reply threads & alerts

- **Voice calling, telephone & SMS:** Browser voice uses API as credential broker; telephone media needs admitted server bridge (`test:product-awareness`, `test:voice-provider`, `test:telephone`, `test:voice-intent`): read [voice calling](../../../docs/standards/voice-calling.md), [SMS inbox delivery](../../../docs/testing/sms-inbox-delivery.md), [agent telephone voice protocol-2](../../../docs/plans/2026-10-20-agent-telephone-voice.md#protocol-2-telephone-runtime-implementation-not-live-acceptance), and [telephone lifecycle](../../../docs/testing/telephone-lifecycle.md).
- **Provider-linked calls & ringing:** Read [calls](../../../docs/standards/calls.md) before changing meeting links, call tools, audience-scoped realtime, or push.
- **Reply threads & webhooks:** Read [reply threads](../../../docs/standards/reply-threads.md) and [channel webhooks](../../../docs/standards/channel-webhooks.md).
- **Web Push & user alerts:** Browser Web Push (`packages/push`, RFC 8291/8292) follows [docs/web-push.md](../../../docs/web-push.md). Direct `@mentions` write durable `UserAlert` rows (mute suppresses push, never the row). A progress notification on the phone that follows a checklist or tickets: [live progress](../../../docs/standards/live-progress.md). For alerts read [user alerts](../../../docs/standards/user-alerts.md), [identity readers](../../../docs/testing/identity-readers-delivery.md), [consumer verification](../../../docs/testing/identity-consumers-delivery.md) (`test:identity-consumers`, `test:ui:identity-consumers`, `test:e2e:invitation-people`, `test:e2e:announcement-confirmation-people`), and [identity CI correction](../../../docs/testing/identity-ci-correction.md) (`test:identity-ci-correction`).
