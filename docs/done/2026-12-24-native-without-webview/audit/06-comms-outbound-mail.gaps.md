# 06 comms outbound, mail, calendar, SMS: gaps

Method note: Clients screens (Outbox, Outreach, Newsletter incl. builder/designer, Forms, Calendar, connected Mail) were checked by finding the Swift/Kotlin that calls the API itself. I did not read every line of every native screen; where a native feature list is derived from endpoint and string greps it says so. Leaf web files were opened through export/hook/endpoint summaries plus targeted reads.

### SMS and phone numbers administration (buy, applications, settings, calls, prepaid)
- Web: admin/src/pages/admin/SmsNumbersPage.tsx, SmsAddNumberPage.tsx, SmsApplicationPage.tsx, SmsNumberPage.tsx, SmsTeamNumberPage.tsx and components/features/sms/*; reached from Admin > Phone numbers.
- iOS: address `/admin/phone-numbers*` is in NATIVE_ADMIN_PAGES (packages/screen-bar/src/admin.ts:46-50); NativeAdminPage.swift:46 draws `api.adminScreen` that admin/src/pages/admin/native-admin/PhoneNumbers.tsx etc. publish. Independent native code only lists/connects numbers to Clients (ClientsAccountsConnect.swift:88, ClientsAccountsDetail.swift:13).
- Android: NativeAdminPage.kt:26 reads `route.adminScreen`; independent code only in accounts/AccountsConnect.kt, AccountsPage.kt.
- Kind: page-fed
- API: /api/v1/comms/sms-administration/* (status, teams/:id prepaid, countries, applications, requirements, payments), /api/v1/comms/sms/numbers (admin/src/facades/sms/*.ts, prepaid.ts:`/api/v1/comms/sms-administration/teams/`)
- Size: L (wizard, requirements forms, identity verification, payment return, calls/transfer, prepaid)

### Email addresses and mailbox administration (edit, test, disconnect, share, transfer, Gmail transfers, automation, sync)
- Web: components/features/mailbox-connections/{EditMailbox,ShareMailbox,PrivateMailboxTransfer,GmailTransferRequests,MailboxAccountControls}.tsx, components/features/accounts/{MailAutomationSettings,MailSyncSettings,MailActionChoice}.tsx, pages/admin/EmailAddressesPage.tsx, AddEmailAddressPage.tsx.
- iOS: `/admin/email-addresses*`, `/admin/connections/:id`, `/admin/personal/accounts*` are page-fed (admin.ts:33-39; NativeAdminPage.swift:46). Native code only creates a personal mailbox (ClientsAccountsMail.swift:57,80) and starts Google (ClientsAccountsMail.swift:44).
- Android: same split (NativeAdminPage.kt:26; accounts/AccountsMailbox.kt:85,122).
- Kind: page-fed (shared/team mailbox connect and every edit action); native Mail cannot edit, test, share, transfer or disconnect a mailbox connection.
- API: /api/v1/comms/mailbox-connections/{id}, /{id}/test, /{id}/adopt, /{id}/agent-access, /mailbox-shares*, /gmail/send-grants*, /google/transfers* (admin/src/facades/mailbox-connections/hooks.ts, sharing.ts, facades/gmail/hooks.ts)
- Size: L

### Email signature management
- Web: components/features/email-signatures/* (company designs, templates, fields, per-mailbox choice, my details).
- iOS: composer-side signature choice is native (ClientsMailSignature.swift:3, ClientsOutreachSignature.swift:128). Settings screens page-fed through ProfileSignature.tsx, CompanySignature.tsx, AccountSignature.tsx, SignatureFields.tsx, SignatureAppearance.tsx (admin.ts `emailAddresses?tab=signature`).
- Android: composer choice native (outreach/OutreachSignature.kt:18); settings page-fed (NativeAdminPage.kt:26).
- Kind: page-fed
- API: /api/v1/comms/email-signature (+ /catalog, /values, /choice), /api/email-signature/images
- Size: M

### Agent mailbox and agent email settings
- Web: pages/AgentMailboxPage.tsx, components/features/mailbox/*, components/features/agents/AgentEmail*.tsx.
- iOS/Android: `/admin/agents/:id/mailbox` page-fed (admin.ts:62, native-admin/AgentMailbox.tsx). iOS AdminMailBody.swift:36 draws only the HTML the page hands over.
- Kind: page-fed
- API: /api/v1/comms/agents/{id}/mailbox (+conversations, messages/{id}/{action}, search, senders), /comms/agent-email/config (facades/agent-mailbox/hooks.ts)
- Size: M

### Email triggers and newsletter-activity triggers
- Web: components/features/triggers/Email*.tsx, internal-event-forms/NewsletterActivityForm.tsx.
- iOS/Android: trigger detail page-fed (admin.ts `trigger`; native-admin/TriggerEmail.tsx, TriggerEvent.tsx).
- Kind: page-fed
- API: facades/triggers/email-trigger-setup.ts, email-reply-consent.ts
- Size: M

### Google and Microsoft 365 connect/integration pages
- Web: components/features/google/GoogleConnect.tsx, microsoft/MicrosoftConnect.tsx, pages/settings/GooglePage.tsx, pages/admin/integrations/*.
- iOS/Android: `/admin/personal/google`, `/admin/apps/integrations/:slug` page-fed (admin.ts:59,52). Gmail start from Clients is native (ClientsAccountsMail.swift:44; AccountsMailbox.kt:74) with fixed capabilities. Microsoft mailbox connect has no native start; only Microsoft calendar start (ClientsCalendarConnections.swift:66, CalendarConnections.kt:30).
- Kind: page-fed (Microsoft mail: missing natively)
- API: /api/v1/comms/connections/{google|microsoft}/start
- Size: M

### Chat card "Connect shared email"
- Web: components/features/channels/EmailAccountConnectCard.tsx.
- iOS: NativeConnectCards.swift:103 shows the card; team scope links to /admin/email-addresses/new (page-fed). Android: cards/CardActions.kt:76 same link.
- Kind: hands-back (to a page-fed page)
- Size: S once email addresses admin is native

### Saved mailbox order
- Web: layouts/admin-shell/clients-menu/useMailboxOrder.ts (localStorage `clients.mailbox-order`, scoped by team).
- iOS/Android: no reader or writer; mailboxes appear in server order.
- Kind: missing
- Size: S (read/write a local preference, or move to a server setting)

### Site-agent page tools on newsletter builder, brand, design store, calendar, mailbox edit
- Web: newsletter-site-agent.ts, brand-site-agent.ts, design-store-site-agent.ts, team-calendar-site-agent.ts, mailbox-edit-page-tools.ts, useEmailHtmlSiteAgent.ts.
- iOS/Android: no counterpart; an agent cannot operate the native editors. UNSURE whether this is wanted; no person-visible control disappears.
- Kind: missing
- Size: L

### Newsletter design previews (fidelity, not breakage)
- Web: DesignThumbnail.tsx, EmailThumbnail.tsx show rendered thumbnails of each design.
- iOS ClientsNewsletterStarts.swift:65 and Android newsletter/NewsletterStarts.kt:58 list designs from the bundled renderer without thumbnails (UNSURE; I did not find thumbnail drawing). Android newsletter rendering needs the React Native Hermes bridge (mobile/src/lib/android-client-renderer.android.ts) staying in the app.
- Kind: missing (minor)
- Size: M

### Email and newsletter HTML renderers: what survives deleting the hosted WebView
| Platform | Engine | path:line | Draws | Native text possible? |
|---|---|---|---|---|
| iOS | custom tokenizer to NSAttributedString in UITextView (no WebKit) | ClientsNewsletterRenderer.swift:198 (ClientsNativeHTML), :154 ClientsAttributedBody; used at ClientsMailThread.swift:171, mail/MailHTMLMessageView.swift:12, AdminMailBody.swift:36, ClientsNewsletterRenderer.swift:100 | received mail, agent-mailbox mail, campaign preview | already native; tables flattened, no layout |
| iOS | WKWebView, JS off, CSP, non-persistent | NativeApprovalMail.swift:85 (NativeMailHTMLView) | agent mail draft HTML in approval cards | yes, ClientsNativeHTMLView could draw it |
| iOS | WKWebView, JS off | packages/mobile-ui/ios/Sources/NessieUI/Containers/NessieHTMLPreview.swift (makeUIView) | authored documents (area 07) | document HTML, not mail |
| iOS | JavaScriptCore | ClientsNewsletterRenderer.swift:40 | runs bundled ClientsRenderer.generated.js to build newsletter/form HTML; draws nothing | n/a, not a web view |
| iOS | WKWebView | ChatAvatarImages.swift:49 | SVG avatars | n/a |
| Android | Compose styled text from EmailMarkup parser | mail/NativeEmailBody.kt:30, mail/EmailMarkup.kt:28; used mail/MailReading.kt:77, newsletter/NewsletterContent.kt:331 | received mail, campaign preview | already native |
| Android | android.webkit.WebView (JS off) via NessieHTMLPreview | packages/mobile-ui/android/nessie-ui/src/main/kotlin/works/nessie/ui/NessieHTMLPreview.kt:42; callers mail/FrozenMail.kt:36, forms/FormPublication.kt:59, DocumentTextPreview.kt:58 | agent mail draft HTML in approval card, contact/signup form preview, documents | mail draft and form preview: yes via NativeEmailBody |
| Android | react-native-webview | mobile/modules/nessie-chat/android-ui/mail/AndroidMailMessageWebView.tsx:125 (via NessieHTMLPreview RN, reached from android-ui/Workspace.tsx:247) | mail message bodies in the older RN workspace | yes; UNSURE whether this RN workspace is still shown (Compose MailPage is routed at PageLayout.kt:88) |
| Android | Html.fromHtml (plain text extraction/entity decode, not a view) | mail/NativeEmailBody.kt:22, MailConversation.kt:217, MailMessageNotices.kt:108, newsletter/NewsletterContent.kt:338 | text only | n/a |
| Android | Hermes (RN) | mobile/src/lib/android-client-renderer.android.ts | same bundled newsletter renderer as iOS JavaScriptCore | n/a |

Android hands any address its router does not know to the web: PageLayout.kt:114 `else -> present-web` (nothing in my area falls there by the registry).

## Checked and complete
- Outbox: list, filters, categories, reader, edit, schedule, send, send all, skip, send back, reasoning, evidence, revision history, conversation chip (iOS ClientsOutreachQueue/Reader/Versions/OutboxWrite; Android outreach/Outbox*.kt)
- Outreach: home, batches (setup, recipients, review, send, cancel, resume), templates (variants, translate, submit WhatsApp variant), merge fields (iOS ClientsOutreachBatch/Templates; Android outreach/OutreachBatch.kt, OutreachTemplates.kt)
- Newsletter: home, campaigns (setup, send, schedule, unschedule, duplicate, resend, resume, delete), report/metrics, recipients, templates, settings, brand, subscriber alerts, designer chat, content editor, pictures, suppression removal on a contact (iOS ClientsNewsletter*.swift; Android newsletter/*.kt, records/RecordMarketing.kt:83). Android builder block-for-block parity with the Puck builder UNSURE.
- Contact forms and signup forms: list, editor, fields, publication/embed, submissions, challenge, consent (ClientsForms*.swift; forms/*.kt)
- Connected Mail: accounts, threads, folders, filters, compose, drafts, attachments, undo send, RSVP, bridges (ticket, finance, channel), save to documents, signature choice (ios/mail/*; android mail/*)
- Calendar: day/week, people filter, events create/edit/delete, schedule meeting, working hours, time off, visibility, calendars management, connect providers (ClientsCalendar*.swift; calendar/*.kt)
- SMS in Clients inbox: reply with segment estimate and credit funding doorway (ClientsInboxComposer.swift:446; inbox/InboxSms.kt:30)
