# Native Clients on iOS

The installed iOS app advertises the sections in ClientsSection.nativeSections. The admin router checks the advertised set before mounting a native page. Each SwiftUI page uses the selected team's scoped ChatAPI grant. Sheet actions and links return through the native stack's shared history. Updating filters on the current path replaces its history entry. Older installed builds and browsers use the web routes.

| Section (`ClientsSection`) | Page or sheet | Addresses |
| --- | --- | --- |
| `dashboard` | ClientsWorkPage | `/comms/dashboard`, `/comms/tasks`, `/comms/tasks/:taskId` |
| `inbox` | ClientsInboxPage | `/comms/inbox`, `/comms/conversations/:id`, `/comms/conversations/:id/client` |
| `outbox` | ClientsOutreachPage | `/comms/outbox`, `/comms/outbox/:itemId` |
| `contacts` | ClientsContactsPage | `/comms/customers` (people, stages, lists, unlinked, suggestions), `/comms/customers/:contactId` |
| `addContacts` | ClientsComposePage | The Contacts "+" menu: `/compose/clients-contacts`, `/compose/clients-list` |
| `records` | ClientsRecordsPage | `/comms/customers/:provider/:teamId/:recordId`, `/comms/objects/...`, `/comms/records/...` |
| `crmSettings` | ClientsSettingsPage and ClientsRecordsPage | `/comms/profile-model/...`, `/comms/fields/:kind`, `/comms/crm-settings`, `/comms/sales-lifecycle` |
| `businesses` | ClientsRecordsPage | `/comms/businesses`, `/comms/businesses/:provider/:teamId/:recordId`, `/comms/locations` |
| `newsletter` | ClientsNewsletterPage | `/comms/newsletter` (all tabs), `/comms/newsletter/campaigns/:campaignId` |
| `newsletterContent` | ClientsNewsletterPage | `/comms/newsletter/campaigns/:campaignId/content` |
| `forms` | ClientsFormsPage and ClientsNewsletterPage | `/comms/newsletter/forms/:formId`, `/comms/contact-forms`, `/comms/contact-forms/:formId` |
| `outreach` | ClientsOutreachPage | `/comms/outreach`, `/comms/outreach/batches/:batchId`, `/comms/outreach/templates/:templateId` |
| `accounts` | ClientsAccountsPage | `/comms/accounts`, `/comms/accounts/:id`, `/comms/accounts/:id/activity/...` |
| `connect` | ClientsAccountsPage and ClientsComposePage | `/comms/accounts/connect`, the Inbox "+" (`/compose/clients-channel`) |
| `settings` | ClientsSettingsPage and ClientsComposePage | `/comms/saved-replies`, `/comms/email-tracking`, `/comms/translation-settings`, the intro (`/compose/clients-intro`) |
| `mail` | ClientsMailPage | `/mail`, `/mail/:source/:accountId`, `.../threads/:threadId`, `.../compose` |
| `calendar` | ClientsCalendarPage | `/calendar` |

[Native stack](../navigation/native-stack.md) · [Installed Clients journeys](../testing/ios-clients-native.md)
