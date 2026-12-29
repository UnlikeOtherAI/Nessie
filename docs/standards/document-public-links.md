# Documents shared by link

For a preview, the **Anyone with the link can view** switch in a document's Share dialog creates a URL anyone can open without an account. Each document has one active link. Turning the switch off, or **Stop sharing** in the settings list, revokes that token, and turning it on again issues a new one. Treat the whole URL as a bearer credential.

## Authority and lifetime

A signed-in person can share a document in the selected team if they can open and edit it under the existing page and space policy. A personal document can be shared by its owner. The same document authority can stop sharing, and an organisation owner or admin can revoke any listed link in the selected team. The API checks live administration authority for that route and requires a permitted browser origin for mutations. An agent, machine credential or delegated user cannot create a link.

`documents.publicLinks` defaults to `allowed` and follows the [scoped setting cascade](scoped-settings.md) from organisation to team. An organisation lock applies its choice to all teams. An unlocked team can set or lock its own choice. Switching sharing off blocks new links and stops existing URLs from opening. It keeps the rows available for revocation. Turning the setting back on can restore links that still meet the other rules, so revoke a link to retire its token permanently.

Eligible pages are documents and files of normal sensitivity. Folders, spreadsheets, packages, private agent documents and pages whose current content has no public projection are ineligible. An anonymous read uses the live view projection without source-scope grants. A document's next publicly readable version can appear at the same URL. The link survives its creator leaving for a team document. It stops opening when the document becomes sensitive, private, archived or deleted. Moving to another team revokes the link in the move transaction. Concurrent creates converge on one active row, under the page lock that coordinates with a move. Creation and revocation write audit records without the token.

## Download links

Right-click a file in Documents or an agent's Files view and select **Share**. Choose a download count (three by default), a fixed deadline in the sender's local time, a single email recipient, or everyone with the link. **Create download link** opens the copy and email actions. Each page has one active link. Stop sharing before changing the terms. Existing preview URLs retain their behaviour.

A new download URL starts with `d_` so an older API cannot treat it as a preview token during rollout. The branded page reads metadata without spending a download. The recipient presses **Download** to start a transfer. The API opens the file and atomically claims one attempt before sending bytes. An interrupted transfer counts. Uploaded files retain their original bytes. A written document with admitted embedded images downloads as a ZIP with Markdown and relative image paths. Preview and attachment routes reject download tokens. The recipient's address stays out of the public response. Email links also hide the filename until verification.

Email delivery uses the deployment's hosted mail transport. The recipient requests a ten-minute code sent to the address the sharer chose. Resends and invitation delivery are rate limited. The first admitted download starts the one-hour window for an email link. Further downloads do not extend it. Count and fixed-deadline links have no first-download timer.

Normal files in an agent's home use the existing selected-team and human editing checks. A download link stays bound to that agent. Agent-private files, canonical instructions and sensitive content remain ineligible.

## Hosts and public routes

`/shared/:token` lives outside the signed-in shell. The link uses the organisation's own admin origin in a tenant-host deployment. A deployment without tenant hosts uses its configured admin origin. The browser sends the page host as `?host=` to the view route, which must reject a link opened at a different organisation's address. The page shows the title and available organisation branding. It renders Markdown, web pages, PDF, picture, video and audio previews, and offers other files as downloads. Internal document links render as text. A Markdown picture is served only when the shared projection references it and it belongs to that page.

A shared HTML file of up to 8 MB opens as the page itself (`viewer: 'html'`; a larger one is a download). The screen draws it in a sealed frame: the page's scripts reach neither Nessie nor the network, its forms send nothing, and the content route answers with plain text, so the API's address never shows somebody's HTML. The page's pictures, stylesheets, scripts and fonts come from `…/files?address=`. That route serves a file only when

- the page's own saved text names that address,
- the address leads to a file in the page's folder or below it, with one of the file types in `document-public-link-files.ts`, and that file could be shared by itself,
- nobody has been given edit access to the page alone. That person could name a file beside the page that they cannot open. Known limit: once that access is taken away again the rule no longer sees it, so an address they wrote into the page before then is served if a picture, stylesheet, script or font by that name exists.

A picture named inside a stylesheet file is not served, because the page's text does not name it.

| Public API | Response |
| --- | --- |
| `GET /api/shared-documents/:token` | View metadata and branding for the permitted host |
| `GET /api/shared-documents/:token/content` | Projected Markdown or file bytes |
| `GET /api/shared-documents/:token/attachments/:attachmentId` | An admitted image referenced by the current shared Markdown |
| `GET /api/shared-documents/:token/files?address=` | A file beside a shared web page that the page names |
| `POST /api/shared-documents/:token/code` | Send a download code to the designated inbox |
| `POST /api/shared-documents/:token/download` | Claim an attempt and return a file attachment |
| `GET /api/shared-documents/:token/logo` | The local organisation's public-link logo, when available |

Every public API response sets `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. The page also sets `noindex` and `no-referrer`. File responses set length, disposition and a sandbox CSP. Audio and video accept a single byte range and answer `206` or `416` as appropriate. Files stream through `FileService` with transfer usage attributed to `public`. Invalid, revoked and otherwise unavailable links share a `404`. Rate limits apply before lookup by IP (300 per minute by default) and after resolution by token (1,200 per minute by default). The `NESSIE_RATE_LIMIT_SHARED_DOCUMENT_IP_*` and `NESSIE_RATE_LIMIT_SHARED_DOCUMENT_TOKEN_*` settings override those limits.

Keep the token out of logs, telemetry and error reports. The API redacts it from request URLs and logs lookup failures without the underlying exception. The browser skips error-reporting setup when opened at a token-bearing location. The public fetch facade omits credentials and referrers, and embedded images use `no-referrer`. Keep public routes and their descendants covered when changing request or error reporting.

## Admin surfaces

- In **My Documents**, **Share** checks the selected page's direct grants and link status before saying only the owner has access. **Retry access check** reloads the people or grants that failed. In a project, it reloads the member list. **Retry link check** reloads the link separately. Choose the access level first. Choosing a person grants access immediately, so the picker stays disabled while the people or grants are unknown and while a change is pending.
- **Get Info** checks a marked link before describing who can open the item. An email link identifies one recipient. An unavailable link keeps its sharing mark until revoked, with a message saying it cannot be opened.
- In **Documents**, a row marked **Shared by link** opens the ordinary document. Its **Sharing…** dialog, the same dialog from the Finder and from the open document's header, is the place to view or change public access and copy the public URL; turning the switch off stops sharing. The ordinary **Copy link** and **Share link** actions use the signed-in document address.
- **Security › Document sharing** holds the organisation and team settings and lists the selected team's unrevoked links with who shared them and when. The list gives the reason a link is unavailable in `notOpening` (`policy`, `sensitivity` or `owner`). **Stop sharing** revokes the token from this list. The list response omits public URLs.
- The management routes are `GET`, `POST` and `DELETE /api/v1/knowledge/pages/:pageId/public-link` plus the administrator's `GET /api/v1/knowledge/public-links`. The row badge uses `sharedByLink`. Composer sharing notices use the live [email media check](email-media.md#live-check-and-link-preview).

## Paired programs

Paired programs can read a document's sharing state and existing address with
`nessie_doc_public_link_get` and list the selected team's entries with
`nessie_doc_public_link_list` (`documents_read`). The list requires live
organisation owner or admin access and omits the URLs.
`nessie_doc_public_link_revoke` (`documents_write`) stops sharing under the
same document and administrator rules as the browser route. The MCP call
authenticates with the paired credential. The browser route still checks origin.

`nessie_doc_public_links_policy_get` (`documents_read`) and
`nessie_doc_public_links_policy_set` (`documents_write`) use the same
organisation and selected-team settings as **Security › Document sharing**.
Both require live organisation owner or admin access. A team write under an
organisation lock returns `SETTING_LOCKED_ABOVE`.

## Email adapter

`EmailDocumentLinks` keeps document sharing authority in `document-public-links.ts`. `describe` reports what Send would do for the selected-team reader and changes nothing. `findActive` is a read-only lookup of live public addresses and card metadata. `ensureForPerson` requires the request's own `AuthorizedActionContext` and can create a missing link outside the send transaction. The permitted browser Send or Schedule paths can call this operation. Agent tools and MCP can use an existing link through their respective send authority. The API composes the full adapter. The scheduled Outbox job and sweep compose its read-only methods.

## Verification

See [rich email focused gates](../testing/focused-gates/rich-email.md) for the policy, move, anonymous byte-serving and signed-out page suites. In the integration journey, copy and open the link signed out, try another organisation's host, then revoke from Documents or Security and confirm the old URL stops opening.
