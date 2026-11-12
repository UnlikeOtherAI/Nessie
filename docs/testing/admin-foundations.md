# Shared admin session and image lifecycles

The incoming-call dialog belongs to its admitted team-content generation.
Accept, Decline and notification intents capture that generation and an operation
sequence. Only the latest mounted operation may publish a result or clear pending
state. Closing the dialog invalidates an outstanding action. A captured notification
is consumed once; rotating a token or replacing the team must not replay it.
Successful no-code responses open the call; unstructured failures use the existing
failure presentation. Known already-accepted and expired conflicts retain their
existing presentations.

Native push cleanup captures the ending bearer, API destination, installation tokens
and outstanding registration writes before terminal logout clears presentation state.
It waits for those writes before sending device DELETEs. This transport can only
delete the named device; it cannot refresh, recover admission or adopt another
account. The server still checks the captured actor. The existing bounded logout
timeout remains: unavailable networks or cleanup exceeding that deadline require
separate server/native verification and are not a guaranteed-delivery mechanism.

Session preferences and `/me` polling use `useSessionQueryClient`, including the
mutation client. Cancelling a held poll, seeding an acknowledged response and the
`user-preferences` write queue therefore have one owner outside the team cache.
The existing content-generation mutation guards still apply.

`useAuthedBlobFromPath` owns authenticated image fetching, pending-read coalescing,
generation checks and object-URL references. The preview and inline-image hooks
remain presentation wrappers: inline 404/410 responses still say **Image removed**,
other failures keep their existing text, and previews retain MIME pinning and
generated-avatar refusal.

`MarkdownImage` owns the reader and editor image policy and placeholder. Known
human-authored reader content may still opt in to remote images. Opening an editor
does not establish that authorship. Uploaded attachments keep authenticated loading;
blocked remote image nodes keep their original URLs and alt text in saved Markdown.
The editor's fallback DOM and clipboard HTML store URLs in inert data attributes.
Tiptap removes React node views during teardown, so its HTML serializer must
preserve the same no-request rule when Done closes the editor. Pasting that HTML
back into the editor restores the original image nodes without fetching their URLs.
The home is the shared Markdown field; the ticket doorway is **Project → Board →
ticket → Description**. The existing **Done** and **Image** buttons stay available.

## Focused checks

On Maxis, with dependencies prepared, export `DATABASE_URL` and `TZ=UTC`, then run:

```sh
pnpm exec turbo run test:admin-foundations test:ui:admin-foundations --filter=@nessie/admin --concurrency=2
pnpm --filter @nessie/admin test:e2e:markdown-image-policy
```

The UI gate is local-only and must never enter CI. Run each new rendered test
alone with `node scripts/run-tests.mjs ui test/<name>.test.ts` from `admin/` after
the Turbo dependency build, as well as the combined gate. The tests mount the
real bridge, generation-bound client, session coordinator, nested query providers,
incoming-call dialog and Markdown editor. HTTP responses are controlled; these
are not PostgreSQL or native notification-delivery tests.

The browser journey reuses the real ticket fixture and its description-editing
doorway at 1280px and 390px. It intercepts an external image origin, requires zero
requests after the fix, displays the uploaded attachment, saves through **Done**
and reopens the description without losing either image link. It starts an isolated
dev server and refuses to adopt an occupied verification port. Use the repository's
existing port environment variables; no native bundle is needed.

## Matched evidence and remaining manual flows

The ticket editor has one changed visible state: editing stored external images.
Reserve exactly four images, two Before/After pairs at 1280px and 390px. The browser
command takes no screenshots by default. Pass `--capture` for the final revision;
pass `--before --capture` on the actual base renderer. For the base, use the same
test-only runner and the fixture's `imagePolicy` data addition without copying any
implementation files. Record both renderer SHAs, fixture provenance, viewport and
light theme. The output defaults to `~/.nessie/testing/admin-foundations`, or
`NESSIE_ADMIN_FOUNDATIONS_ARTIFACTS_DIR`. Embed matching pairs in the final PR;
never commit images. No call screenshots are allocated until the coordinator
finishes the final PR's visibly changed-state inventory.

Also manually exercise delayed Accept and Decline success/failure across team
switch, account switch and cross-tab logout. No old caller, channel or meeting URL
may return. Verify a current network failure reaches the existing failure dialog.
Hold `/me` while saving Appearance navigation and focus/star preferences, release
the older read, and confirm the saved choice remains. Verify uploaded, missing
and failed images in the real ticket description and an attachment preview.

On a configured local renewable native account, hold a push registration, sign
out, release registration and inspect the device row's `inactiveAt` in PostgreSQL.
Repeat with registration already settled. A later eligible notification must not
arrive. Verify no refresh or replacement-account bearer is used. This needs an
existing native installation and configured push delivery; no native source or
build inputs change in this tranche, so do not rebuild an app for it.

The touched surfaces expose Accept, Decline, Join, Close, description editing,
Done, formatting and image upload as clickable controls. Link-popover actions
belong to the shared toolbar; this image-policy change does not modify that toolbar.
