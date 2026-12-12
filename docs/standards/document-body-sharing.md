# Sharing one published document body

The document reader owns **Let {project} read this**, also available after a
version was published. Its dialog asks "Let everyone in {project} read version
{n}?" over the exact published text, says who will see it, that allowed email
replies can quote it, that drafts and source files stay private and that a new
version asks again, and the person explicitly chooses **Share**. Opening or
closing it grants nothing. Publication alone still retains source
restrictions. There is no implicit migration or release of existing documents.

The release reuses `DisclosureGrant`, with an exact knowledge-version subject
and project audience. It does not create a page, alter the version's original
basis, share its source scopes, or grant access to history, pending drafts,
attachments, labels, annotations or unversioned metadata. The readable projection
contains only the published body and its own caption. Future published versions
need a new review; restoring a pointer does not change the immutable grant pins.

Only a signed-in human publisher may review or approve. Agent actors, delegated
agent contexts and paired agent credentials are refused. The publisher must
currently manage the selected-team project document, read its complete source
basis and be the one recorded author of any private conversation behind it
(`assertDisclosureOriginalAuthor`). Unknown or other private conversation
authors cannot be released by a reader. A reply's Share no longer asks this
([requester authority](disclosure-boundaries/requester-authority.md#shares-and-grants));
whether a document body should follow is not yet decided. Fresh UOA
proofs are prepared before locks and consumed without network fallback under the
page/dispatch locks. Native local installs retain current local membership checks.
No copied identity or durable UOA membership is introduced.

The review API is `GET /api/v1/knowledge/pages/:pageId/project-body-disclosure`.
Its response names the exact body, version, project and body/basis hashes. `POST`
to that same route accepts only versionId, projectId, contentHash and basisHash.
A stale or different publication/body/basis is refused. Revocation uses the
existing owner-only `DELETE /api/v1/workflows/disclosure-grants/:grantId` lifecycle and the
same dialog's **Stop sharing** action.

Every use rechecks the live grant, publisher's current source access, project
entitlement, selected team, page/space visibility and current published pointer.
List, exact page read and search use the same published-body projection. Raw
versions and source evidence keep their original access rules. The run records
an immutable version/hash receipt and the exact disclosure grant id. Previously
consumed raw sources remain in the additive run sink; a release cannot authorize
such a separate read.

Finder and Project Docs use the required provider `listPageSummaries` read.
It batches every version's source/basis facts and uses this same projection
for a reader restricted to a published body. Only the exact published text
needed for its caption is hydrated; body, storage reference and version comment
are removed before the summary response. Full page/history and worker
`listPages` reads retain their original body and integrity receipt contracts.
See [Documents menu loading](../testing/document-menu-loading.md) for query and
rendered-flow verification.

A confined private email watch may use that body only inside its explicitly
reviewed project. Before SMTP/Gmail dispatch the existing current-owner and
permission checks additionally revalidate each admitted body receipt and its
release. Fresh publisher authority is prepared after provider reads and before
transport locks; grant/publication/source mutations cannot race the final check.
Ordinary email still needs its exact human Send. The release never grants an
email recipient, mailbox, model host, or standing source permission.

Agents may point a person to the existing document and explain **Let {project}
read this**; no MCP verb approves release. `kb_list` reports no readable
published pages in the current scope, rather than claiming a project is empty.
Existing `kb_search.projectId` is the explicit project filter. Local inference
`source_not_allowed` produces a source-permission notice; it never retries a
model or widens the computer's source access.

## Verification

Use `test:document-links` through Turbo on knowledge/API/worker with an exclusive
migrated `DATABASE_URL`; the worker case covers an existing v4, private ancestors
and pending draft, original basis retention, exact project, current publisher
access, revocation/publication changes, actual confined tools and once-only SMTP.
The API case refuses agent/delegated approval and stale or widened request args.
Run the local headless `@nessie/admin test:e2e:knowledge-body-sharing` journey at
1280 and 390 px. It reviews already-published text, cancels without granting,
shares/revokes through real HTTP, checks a source-restricted reader's body-only
view, and proves an old reviewed version cannot release a new publication.
