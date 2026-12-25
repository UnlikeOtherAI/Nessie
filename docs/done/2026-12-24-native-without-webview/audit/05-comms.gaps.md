# 05-comms gaps (iOS and Android Clients vs. web)

Method note: web files were skimmed (head); native counterparts were found by capability search and read at the key files. No WebView is used anywhere in the Clients native code on either platform.

### Clients sidebar menu
- Web: admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx, CommsSidebarNav.tsx; reached from the Clients entry in the shell menu.
- iOS: the phone and iPad menu is drawn from a `menu` message whose model the hidden page publishes (mobile/modules/nessie-chat/ios/PhoneStack.swift:334, PhoneStackRoutes.swift:209). It disappears with the WebView. / Android: static list with no counts, channel/stage/list/mailbox rows, add-channel, new/delete list or mailbox reorder (android/.../home/ReturningMenu.kt:45).
- Kind: page-fed (iOS), missing (Android)
- API: /api/v1/comms/overview, lifecycle stages, contact lists, channels, mailboxes (facades/comms/overview.ts, comms-contact-lists/hooks.ts)
- Size: L

### Hand-backs to /settings/* (no native presenter)
- Web: admin/src/router.tsx:429-436; reached from Clients after mailbox connect, Google reconnect, paired programs, accounts tab=mail.
- iOS: ClientsAccountsMail.swift:84,127-130; ClientsAccountsDetail.swift:88,117; ClientsMailPage.swift:74,138; ClientsCalendarPage.swift:68 / Android: accounts/AccountsMailbox.kt:70,125; mail/MailPage.kt:53,212,271; calendar/CalendarPage.kt:226,317
- Kind: hands-back (docs/navigation/overview.md:272 says these fall back to the web stack)
- API: /api/v1/google/*, /api/v1/comms/accounts/mailbox/* (mailbox settings, programs)
- Size: M

### Google/Microsoft/Slack account sections and capability picker
- Web: components/features/comms/CapabilityPicker.tsx, useConsentPicker.ts, useConnectionLanding.ts, pages/settings/connections/CommsAccountSections.tsx
- iOS: comms_connect card sends Google to /settings/google (NativeConnectCards.swift:81) / Android: same (cards/CardActions.kt:114-150), Microsoft to /admin/apps/integrations/microsoft-365
- Kind: hands-back
- API: google/microsoft consent start endpoints with capability list
- Size: M

### Hand-backs to PAGE_FED /admin/* screens
- Web: /admin/apps/deep-crm, /admin/connections, /admin/email-addresses(?tab=signature), /admin/agents/new and /<id>
- iOS: ClientsSettings.swift:59, ClientsRecordsPage.swift:115, ClientsWorkSetup.swift:46, ClientsNewsletterForm.swift:86, ClientsOutreachSignature.swift:180, ClientsAccountsAccess.swift:97; Sheets/ClientsComposePage.swift:18 passes ?team= which the admin `app` route refuses / Android: settings/ClientSettingsPage.kt:39, work/ClientWorkPage.kt:104, outreach/OutreachSignature.kt:90, accounts/AccountsAccess.kt:90
- Kind: hands-back (these screens are fed by the web controllers in native-admin/*; they break with the WebView)
- API: depends on area 12; email addresses and agent creation have normal REST endpoints
- Size: M (shared with area 12)

### DeepCRM team controls
- Web: components/features/deep-crm/DeepCrmTeamControls.tsx, DeepCrmCapabilityGroups.tsx, deep-crm-readiness-copy.ts, facades/integrations/deep-crm-hooks.ts
- iOS/Android: only on the page-fed admin app page (native-admin/AppSetup.tsx); no native API caller
- Kind: page-fed
- API: /api/v1/integrations/products/deep-crm/{agent-tools,tool-groups,sync}
- Size: S

### Apple Business Messages channel connect
- Web: components/features/comms/AddChannelDialog.tsx:149-200, facades/comms/apple-business.ts
- iOS: none / Android: none (no apple_business in either Clients code)
- Kind: missing
- API: GET /api/v1/comms/apple-business/status, POST /api/v1/comms/apple-business/connect
- Size: S

### CRM suggestions in a conversation (Android)
- Web: CommsCrmSuggestionCard.tsx, CommsCrmSuggestionTargetPicker.tsx
- iOS: complete (ClientsInboxAnnotations.swift:91) / Android: read-only note and a navigation link (inbox/ClientInboxAnnotations.kt:11); no add, confirm, dismiss, recheck or pick-whose
- Kind: missing (Android)
- API: POST /api/v1/comms/crm-suggestions/<id>/decision|confirm, POST /api/v1/comms/conversations/<id>/crm-suggestions/retry
- Size: S

### Ticket from conversation (Android)
- Web: tickets/ConversationTicketDialog.tsx
- iOS: complete (ClientsInboxTicketOptions.swift:35) / Android: project, board, priority, title, detail only (inbox/ClientInboxTickets.kt:22); no type, assignee, epic/parent, labels, deadline, task search
- Kind: missing (Android)
- API: /api/v1/tasks/search, task create
- Size: S

### Nessie Support reporter facts in client panel
- Web: NessieSupportReporterFacts.tsx, shown from CustomerContextPanel.tsx:106
- iOS/Android: client panel (ClientsInboxClient.swift:3, inbox/ClientInboxReader.kt:65) shows none of the team, company, build/agent, device lines
- Kind: missing
- API: conversation reporter/provenance fields
- Size: S

### Android inbox filter chips
- Web: FilterChipList.tsx, CommsInboxChips.tsx
- iOS: ClientsInboxPage.swift:184 chips for all criteria / Android: team, assignee, contact, stage, lifecycle and search are applied but not displayed or removable (inbox/ClientInboxPage.kt:47)
- Kind: missing (Android)
- API: none new
- Size: S

### Customer question card labels (Android)
- Web: components/features/channels/clients-question-card.ts
- iOS: NativeCustomerQuestion.swift translated / Android: no clientsQuestion handling anywhere; generic card. UNSURE exact rendering.
- Kind: missing (Android)
- API: none
- Size: S

### Saved-reply slash shortcut
- Web: slash-token.ts. Neither platform has it; both have a saved-replies button (ClientsInboxComposer.swift:285, inbox/ReplyLibrary.kt). Kind: missing (minor). Size: S

## Checked and complete
- Inbox queue, filters (iOS), search, sort, new SMS/email, reply, note, resolve, assign, agent take over/resume, translation, delivery ticks, typing, attachments, saved replies, sales stage, client panel and merge links
- WhatsApp connect (system web-auth session / native authorization), Meta connect (external browser + polling), SMS connect, website chat create and editor (look, intake, limits, install, answers, translations, preview)
- Channel services, people, agents, phone share, disconnect, rename, activity
- Contacts: people, unlinked, suggestions, lists, merge/unmerge, assignment, language policy, import (file, paste, HubSpot, Mailchimp, LinkedIn)
- CRM records: create, edit, fields, lifecycle stages, watch, affiliations, hours, journal, relations, finance
- Sales lifecycle, saved replies, tracking and translation settings, tasks, dashboard and setup guide, contact and signup forms, DeepCRM approval card
