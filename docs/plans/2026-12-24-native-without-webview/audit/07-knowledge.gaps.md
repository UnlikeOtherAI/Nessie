# 07-knowledge: gaps when the WebView goes

Native Docs today is a small, independent client (no page needed): space list, Latest, Shared with me, Agents, a flat page list per space or project (title filter only), create space, create text document, read a document as plain text, edit title and body as plain text. Everything else in Docs is web only. Paths below are relative to the repo root. N = mobile/modules/nessie-chat, A = N/android/src/main/java/works/nessie/chat.

### Document deep links hand back to the web or land on the wrong screen
- Web: admin/src/navigation/knowledge-document-path.ts:44 (/documents/:space/:page), admin/src/navigation/KnowledgePageRedirect.tsx (/knowledge-base/pages/:id), admin/src/components/features/knowledge/useKnowledgePageDeepLink.ts (?spaceId=&pageId=). Reached from mail document links, chat cards, approvals "Open page", Deep Water results, old chat links.
- iOS: /documents/:space/:page is in no native table (packages/screen-bar/src/projects.ts has only /knowledge-base and /projects), and /knowledge-base/pages/:id is not matched, so both hand back. /knowledge-base?spaceId=&pageId= (N/ios/NativeApprovalTool.swift:40, NativeCompanionPlans.swift:42) draws the knowledge home and drops the page (N/ios/Projects/KnowledgeBasePages.swift:5). /knowledge-base/spaces/S/items/... ignores the items (KnowledgeBasePages.swift:244). /projects/P/docs/folder/F passes F as the space id (ProjectsPage.swift:64), /projects/P/docs/<pageId> opens the root list.
- Android: same hand-backs for /documents and /pages. ?pageId is never read. /projects/P/docs/spaces/S/items/.. takes "spaces" as the page id (A/projects/ProjectsPage.kt:153). /knowledge-base/spaces/S/items/.. opens the last id as a page, folders included (A/projects/KnowledgeBasePages.kt:38).
- Kind: hands-back (plus wrong-screen)
- API: GET /api/v1/knowledge/pages/:id then route by its space (web resolves it in useKnowledgePageDeepLink.ts)
- Size: S

### Reading a document faithfully (rich text, markdown, HTML, images, wikilinks, embeds)
- Web: admin/src/components/features/knowledge/DocumentBody.tsx, RichTextContent.tsx, lib/knowledge-body.ts:2 (bodies are stored as HTML).
- iOS: body shown as raw text (N/ios/Projects/ProjectDocsPage.swift:195). Android: same (A/projects/ProjectDocsAndTables.kt:209). A document written on the web shows tags as text. Native also prefers latestVersion over publishedVersion for published-read-only pages.
- Kind: missing. Engine today: SwiftUI Text / NessieText. A WebView-free renderer for HTML and markdown is needed.
- API: GET /api/v1/knowledge/pages/:id (already used)
- Size: M

### Editing documents (editor, autosave, conflicts, labels, publish)
- Web: RichTextEditor.tsx, PageEditor*.tsx, usePageAutosave.ts, useVersionedAutosave.ts, PageEditorForm.tsx.
- iOS/Android: one Save button sends PATCH /pages/:id {title, body} with the raw stored HTML in a text area (ProjectDocsPage.swift:262, ProjectDocsAndTables.kt:236). No toolbar, tables, embeds, mentions, autosave, revision fence, conflict recovery, labels, summary, publish. Only a text document can be created, never a folder.
- Kind: missing. Risk: editing an HTML body as text can break it. UNSURE whether the API rejects stale writes.
- API: PATCH /pages/:id, POST /pages/:id/publish, POST /spaces/:id/pages (hooks.ts:279-310)
- Size: L

### Spreadsheets (IronCalc: view, edit, formulas, formatting, sheets, import, export, history, live)
- Web: admin/src/components/features/knowledge/spreadsheet/** (SpreadsheetPane.tsx, workbook-engine.ts wasm, live/sync-engine.ts), reached by tapping a spreadsheet in Docs or a ticket.
- iOS/Android: nothing. A spreadsheet row opens the text reader and shows an empty body. No engine: neither platform has IronCalc or any spreadsheet model for Docs. Android OfficeRenderer reads xlsx only for finance files.
- Kind: missing
- API: GET /pages/:id/spreadsheet, GET/POST /pages/:id/spreadsheet/ops, POST /spaces/:id/spreadsheets and /import, /spreadsheet/versions and /structure (facades/knowledge/spreadsheet-hooks.ts:51-108, spreadsheet-live.ts:65-85)
- Size: L (needs the engine on both platforms, e.g. the IronCalc Rust crate, or a server-rendered read-only view as a first step)

### Viewing files in Docs (PDF, images, video, Office, code, markdown file, archive, xlsx)
- Web: FileNodeViewer.tsx, ReadableFilePreview.tsx, WorkbookFilePreview.tsx, ArchiveContents*.tsx, MarkdownFileEditorDialog.tsx.
- iOS/Android: file rows open the text reader, which is empty. Engines that exist but are not wired to Docs: iOS QuickLook (N/ios/ChatMedia.swift:8, mail/NativeMailThreadView.swift:5), Android PdfRenderer/OfficeRenderer/BitmapFactory (A/AttachmentPreview.kt:32, finance/DraftFiles.kt:56). Video has no player in Docs.
- Kind: missing
- API: GET /pages/:id/versions/:v/download, /contents, /workbook, /archive (file-hooks.ts:25,97)
- Size: M

### Wireframes, HTML files and mermaid/code pages
- Web: wireframe/**, html/**, HtmlFileViewer.tsx, DesignConversation.tsx.
- iOS/Android: nothing. Web renders both in a sandboxed iframe (render.ts, usePreparedHtml.ts). Mermaid is not rendered natively anywhere I looked. No native engine; deleting the WebView leaves no HTML renderer.
- Kind: missing
- API: GET /pages/:id/package, /package/download, /design-conversation
- Size: L

### Uploading into Docs, new folder, new file types
- Web: UploadQueue.tsx, useUploadQueue.ts, new-file-types.ts, NewFolderRow.tsx, SpreadsheetCreateDialog.tsx.
- iOS/Android: the only create is a text document (ProjectDocsPage.swift:179, ProjectDocsAndTables.kt:174). /knowledge/uploads is used for chat, mail and newsletter attachments only (N/ios/ChatAPI.swift:381, A/PageRoute.kt:170). No file upload to a space, no folder create, no new version upload.
- Kind: missing
- API: POST /spaces/:id/files (api/src/routes/knowledge-base-files.ts:71), POST /pages/:id/file-version
- Size: M

### Move, copy, rename, delete, restore, archive, bulk select, download
- Web: FinderContextMenus.tsx, MoveToDialog.tsx, RenameRow.tsx, delete-confirmation.ts, useFinderPageActions.tsx, bulk-download.ts, useFinderTransfers.tsx.
- iOS/Android: no row menus or selection at all; nothing writes except create and PATCH title/body.
- Kind: missing
- API: DELETE /pages/:id (hooks.ts:317), POST /pages/:id/move (finder-hooks.ts:194), POST /transfers (finder-hooks.ts:240)
- Size: M

### Versions, history and activity
- Web: VersionHistory.tsx, KnowledgeHistoryDialog.tsx, DocumentActivity.tsx, SpreadsheetHistoryPanel.tsx.
- iOS/Android: none.
- Kind: missing
- API: GET /pages/:id/versions (hooks.ts:198), POST /pages/:id/versions/:v/restore (hooks.ts:326), GET /pages/:id/activity (history.ts:23)
- Size: M

### Comments, notes, mentions
- Web: comments/*.tsx, notes/PageNotesLayer.tsx.
- iOS/Android: none; no call to /annotations anywhere in native code.
- Kind: missing
- API: /pages/:id/annotations, /comments, /notes, /annotations/:id/{replies,resolve,reopen,reactions} (comment-hooks.ts:49-108)
- Size: M

### Sharing: people, teams, public links, access readout, copy link
- Web: finder/ShareDialog.tsx, AccessReadoutDialog.tsx, DocumentPublicLinkSection.tsx, useDocumentLinkShare.ts, document-link.ts.
- iOS/Android: none. No share, no public link, no copy link. Only mail document links are built as text (N/ios/mail/NativeMailComposeSheet.swift:301).
- Kind: missing
- API: /pages/:id/shares (share-hooks.ts:29), public links (public-links.ts:18-61)
- Size: M

### Live collaboration, presence and conflict recovery
- Web: facades/knowledge/presence-lane.ts, lib/collaboration-presence/*, spreadsheet/live/*, presence/DocumentPresenceMarks.tsx.
- iOS/Android: none. Native Docs has no live lane; lists refresh by pull only.
- Kind: missing
- API: documentLiveStreamPath (presence-lane.ts), /messaging/events/stream
- Size: L

### Live document stream in a chat thread
- Web: channels/DocumentStreamDialog.tsx, DocumentStreamChip.tsx, DocumentTargetBar.tsx, facades/threads/document-stream*.ts.
- iOS: a non-tappable "Writing title..." row (N/ios/ChatTranscriptViews.swift:275, ChatTranscriptStore.swift:376). Android: a list row "Thinking..." with the title (A/conversation/ConversationTranscript.kt:435).
- Kind: missing (partial row only)
- API: GET/POST /messaging/threads/:id/document-streams, .../:session, .../:session/target (document-stream.ts, document-stream-retarget.ts)
- Size: M

### Documents on a ticket (links, pages, files, spreadsheet)
- Web: projects/kanban/TaskDocuments.tsx, TaskDocumentLinks.tsx, TaskDocumentLinkPicker.tsx.
- iOS/Android: the ticket sheets have no document section (N/ios/Projects/ProjectTicketSheet.swift, A/projects/ProjectTicketSheet.kt).
- Kind: missing
- API: /knowledge/tasks/:id/{pages,files,links} (task-docs-hooks.ts, task-document-links.ts)
- Size: S-M

### Admin screens that show documents but are page-fed
- Web: agents/AgentDocumentsTab.tsx (agent Documents tab), triggers/DocumentTriggerFields.tsx and document-trigger-*.ts (document-changed triggers), knowledge/DocumentPublicLinkSettings.tsx (/admin/security?tab=document-sharing), platform-skills/document-model.ts, sms/ApplicationDocument.tsx, task-sets/document-source.ts, facades/billing/document-*.ts, facades/agents/document-download.ts.
- iOS: N/ios/NativeAdminPage.swift:20 only draws api.adminScreen published by the web page. Android: A/admin/NativeAdminPage.kt:26 the same. No native API call exists for these. They stop working when the WebView goes.
- Kind: page-fed
- API: GET /agents/:id/documents, trigger CRUD, /document-public-links, /billing-platform/billing/*, phone applications. I did not read these routes.
- Size: L together (each screen S-M)

### Deep Water research view and other product views
- Web: DeepWaterResearchView.tsx, ProductDocumentsView.tsx, product-documents-registry.ts at /knowledge-base/views/:view.
- iOS/Android: views/* is mapped to the Tables page (N/ios/Projects/KnowledgeBasePages.swift:34, A/projects/KnowledgeBasePages.kt:53). Cards link to /knowledge-base/views/deep-water-research (NativeCompanionPlans.swift:115, A/cards/CardResources.kt:259) and get the wrong screen.
- Kind: missing
- API: not read
- Size: M

### Space management (create with members/visibility, rename, members, delete) and storage
- Web: CreateSpaceDialog.tsx, SpaceSettingsDialog.tsx, MemberChecklist.tsx, FolderSettingsDialog.tsx, StorageUsageMeter.tsx.
- iOS/Android: create by name only (KnowledgeBasePages.swift:131, KnowledgeBasePages.kt:151). No settings, members, visibility, folder settings or usage meter.
- Kind: missing
- API: /knowledge/spaces (POST/PATCH/DELETE), file-hooks.ts storage usage
- Size: M

### Search, paging and row facts in Docs
- Web: knowledge search, FinderRow.tsx badges, indexing-copy.ts, recent-pages-hooks.ts.
- iOS/Android: space page list filters by title on the device only (KnowledgeBasePages.swift:268); /knowledge/search is used only inside pickers. Latest and Shared load one page, no cursor (KnowledgeBasePages.swift:185). No indexing, review, status, shared marks, sort, view modes, recent documents on a project.
- Kind: missing
- API: POST /knowledge/search (used by pickers), GET /knowledge/latest?cursor, /knowledge/recent-pages
- Size: S-M

### Wikilinks, backlinks, dashboard widget embeds
- Web: wikilink/*, backlinks/LinkedFromPages.tsx, widget-embed/*.
- iOS/Android: none; the body text shows the markup.
- Kind: missing. Size: M

### Computer folder sync, save chat attachment to Docs
- Web: finder/FolderSyncChip.tsx; facades/knowledge/attachment-save.ts (/api/attachments/:id/save-to-docs).
- iOS/Android: no sync chip. Mail attachments can be saved (N/ios/mail/SaveToDocumentsSheet.swift:191, A/mail/MailDocuments.kt:72) but chat attachments cannot.
- Kind: missing. Size: S

### Markdown formatting toolbar in composers (Android)
- Web: shared/markdown-editor/RichTextToolbar.tsx.
- iOS has a markdown format menu in the mail composer (N/ios/ClientsMailEditor.swift:9). Android: UNSURE, I found no formatting toolbar in its mail composer.
- Kind: missing (Android). Size: S-M

## Checked and complete
- Saved spreadsheet as a contact import source: iOS N/ios/ClientsContactsImport.swift:134, Android A/contacts/ContactImport.kt:149.
- Attach a Nessie document to an email (spaces, pages, search): iOS N/ios/mail/NessieDocumentPickerSheet.swift:149, Android A/mail/MailDocuments.kt:40.
- Save a mail attachment into Docs with space and parent choice: iOS N/ios/mail/SaveToDocumentsSheet.swift:191, Android A/mail/MailDocuments.kt:72.
- Document pickers for outreach (N/ios/ClientsOutreachDocumentPicker.swift:44) and newsletter assets (N/ios/ClientsNewsletterEditor.swift:115, A/newsletter/NewsletterContentAssets.kt:35).
- Knowledge home with Latest, Shared with me, Agents, Spaces, Tables list and create space (name only), both platforms.
- Email body rendering (not through the web iframe): N/ios/mail/NativeMailThreadView.swift, A/mail/NativeEmailBody.kt:60.
