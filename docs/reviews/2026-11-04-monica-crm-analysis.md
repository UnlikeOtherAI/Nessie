# Monica ideas for Deep CRM

Monica is useful as a product reference for remembering relationships. It is
not a replacement for Deep CRM. Deep CRM already has typed records, links,
activities, notes, tasks, history, saved views, privacy controls and imports.
The opportunity is to turn those primitives into a useful contact experience.

This is a source review on 2026-11-04, not a runtime benchmark or security audit.
Monica's `main` README labels that branch beta; its supported stable line is
`4.x`. Stable feature claims below come from `4.x`; implementation observations
come from `main`. No Monica code is copied into Nessie.

## How it is structured

The beta is a PHP/Laravel application with Vue 3/Inertia pages and Vite builds,
including an SSR build. Its domain folders group contact operations into focused
services. Services validate input, resolve account/vault/contact dependencies,
and check the author's role before changing Eloquent models. Vaults separate
sets of contacts; the model layer relates the detailed contact facts, while feed
items refer to the underlying events. Reminder schedules are separate from the
contact's reminder definition and from each user's notification channels.
These separations are more useful to us than adopting its framework or tables.
The manifests declare the stack; this review did not install or execute it.

## What to take from it

| Monica pattern | How it works in the inspected source | Application to Deep CRM |
| --- | --- | --- |
| Relationship context | Contacts have explicit relationship types, job information, important dates, calls, notes and quick facts. Relationship writes validate the other contact in the same vault and the relationship type in the account. | Present Deep CRM's existing typed links as readable relationships on the person page: role, company and relevant people. Keep the selected team as the boundary. Do not create another relationship store. |
| A useful contact timeline | A feed item records an action, author, contact and typed reference to its underlying activity. | Compose the existing activities, notes and meaningful changes into one timeline. Separate human relationship history from administrative audit telemetry. Link back to the original email/conversation rather than copy entire messages by default. |
| Follow-up cadence | Stable Monica advertises stay-in-touch intervals and reminders; beta schedules reminder deliveries separately for each user's notification channels and preferred local time. | Add an explicit “next contact” date and optional cadence to an existing contact/task surface. Reset cadence only on a defined completed interaction. Agents can propose follow-ups; sending still needs the existing authority. |
| Important dates with incomplete knowledge | Reminder scheduling distinguishes dates with and without a year. Beta uses a sentinel year internally and converts the recipient's preferred time to UTC. | Model unknown year explicitly, not as an invented birthday. Test leap days, month ends, DST, changed time zones, duplicate delivery and disabled channels. Do not copy sentinel dates into CRM records. |
| Short, configurable contact pages | Beta templates contain ordered pages/modules, while contacts can show quick facts. | Start with a small shared person summary: role/company, last meaningful interaction, next action and relevant notes. Reuse Nessie's record surface. Only add user layout configuration when a demonstrated need exceeds saved views. |
| Portable contact data | Stable Monica lists vCard import/export and CardDAV/CalDAV. Beta contacts retain remote URI, ETag and UUID metadata. | Consider a bounded vCard importer/exporter after core contact flows. Preserve provenance and identifiers; make conflict and deletion handling explicit. A full DAV server is a separate interoperability project, not a prerequisite for CRM. |

## What Deep CRM already provides

The current [MCP surface](https://github.com/UnlikeOtherAI/deepcrm.live/blob/main/docs/mcp-surface.md)
exposes schema/records, links, lists/views, activity, search/quality, compliance and
IO. It already includes relation types, activities/tasks/notes, history, merges,
privacy/redaction, consent/suppression, change feeds and webhooks. Monica does
not justify rebuilding those services. Proposals above should first use their
existing APIs and Nessie's existing person, business and conversation pages.

The current [tenant resolver](https://github.com/UnlikeOtherAI/deepcrm.live/blob/main/api/src/services/tenancy.ts)
provisions by stable UOA organisation/team references and applies the `system`
template. It does not itself install the `standard_crm` schema. Nessie's automatic
connection therefore prepares that schema under the first eligible owner's or
admin's own authority. A member-first tenant cannot be given borrowed admin
rights. If immediate member-first provisioning is required, Deep CRM should own
an explicit standard-schema provisioning policy and tests for it.

## Suggested order

1. Ship the requested storage simplification: Deep CRM automatically linked to
   the selected team; HubSpot available only to agents as a connector.
2. Review the actual person page against three questions: who is this person,
   what happened last, and what should happen next? Compose the existing data
   into that page before adding new fields or navigation.
3. Implement follow-up cadence and partial-date reminders only with a clear
   owner, notification channel, timezone and idempotent delivery contract.
4. Consider contact interchange after real import/export demand establishes its
   scope. Keep provenance, deduplication and deletion semantics explicit.

These are recommendations, not additional feature changes in this PR. Do not
copy Monica's account/user/vault persistence into UOA-backed products. UOA stays
the identity and membership authority; product storage keeps stable references
and product-owned data. Monica is AGPL-3.0; independent implementation from the
product ideas avoids introducing its code as an undeclared dependency. Any
future code reuse needs a separate license review.

## Primary sources inspected

- [Monica repository and beta notice](https://github.com/monicahq/monica)
- [Stable 4.x feature list](https://github.com/monicahq/monica/blob/4.x/README.md)
- [Backend dependencies](https://github.com/monicahq/monica/blob/main/composer.json)
- [Frontend and build scripts](https://github.com/monicahq/monica/blob/main/package.json)
- [License](https://github.com/monicahq/monica/blob/main/LICENSE)
- [Contact model](https://github.com/monicahq/monica/blob/main/app/Models/Contact.php)
- [Relationship service](https://github.com/monicahq/monica/blob/main/app/Domains/Contact/ManageRelationships/Services/SetRelationship.php)
- [Contact feed item](https://github.com/monicahq/monica/blob/main/app/Models/ContactFeedItem.php)
- [Reminder scheduling](https://github.com/monicahq/monica/blob/main/app/Domains/Contact/ManageReminders/Services/ScheduleContactReminderForUser.php)
- [Reminder recurrence](https://github.com/monicahq/monica/blob/main/app/Domains/Contact/ManageReminders/Services/RescheduleContactReminderForChannel.php)
- [Template pages](https://github.com/monicahq/monica/blob/main/app/Models/TemplatePage.php)
- [Service validation and permissions](https://github.com/monicahq/monica/blob/main/app/Services/BaseService.php)
