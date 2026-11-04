# Mobile document actions

The document's shared header owns Share link; opening a file from Documents or
project Docs is its doorway. The active folder owns New → Upload on phones,
including populated nested folders. Both reuse the existing shared surfaces.

Run `test:document-link-share` through Turbo for `@nessie/admin` and
`@nessie/mobile`, with `DATABASE_URL` exported. These unit cases perform no
SQL writes. They cover selected-team links, native capability gating, request
correlation, cancellation/failure, source and URL validation, concurrent sheets
and stale-document acknowledgements. Run mobile typecheck for the native caller.

Run local headless `@nessie/admin test:e2e:document-folder-upload` with
`DOCUMENT_UPLOAD_EVIDENCE_DIR` outside the checkout. It checks the real folder
picker doorway, exact upload bytes/destination and retry visibility at phone
and desktop widths with controlled HTTP. It also checks file and document
Share link headers, Web Share payloads, native request/acknowledgement wiring
and the older-app update message. Native device OS sheets are outside
this browser proof; the bridge unit checks do not prove an installed release.

## Review and evidence — 2026-11-04

An independent Anthropic CLI review requested Opus and inspected synthetic
phone/desktop screenshots plus the sharing hook and native bridge. Adopted:
immediate failure for a trusted but invalid request, state keyed by document
identity, cancellation of retired web listeners, and an access-preserving
accessible label. The suspected missing native capability was disproved by
`nativeShellInfoScript` and its passing contract tests: it injects `linkShare`
on boot and republish. The translucent menu capture was taken mid-animation;
settled screenshots show the existing opaque menu. No menu styling changed.
Browser share failures remain visible rather than silently changing to a
clipboard write. Existing Download icon wording was outside this change.

The focused browser journey passed for populated nested folders, exact upload
bytes and destination, document/file share payloads, native acknowledgements
and older-app guidance at 390/1280 px. Bridge tests passed 21 cases. Admin and
mobile typechecks, changed-source ESLint and seven-locale translation lint passed.
The broader attachment-viewer journey passed at 1280 px but timed out waiting
for the PDF scroll region at 768 px; it is not recorded as a complete pass.
Platform payload tests retain the document title on iOS through `message`
(the installed React Native source ignores `content.title` there) and on
Android through its shared message and title. Native OS sheets have not been exercised on an installed device.

The follow-up review inspected all ten settled screenshots and the updated
bridge/hook and found no blocking issues. A separate focused synthetic PDF
journey verified rendered PDF canvases and exact Share link payloads at 390
and 1280 px. The folder journey also verifies New remains reachable after
Back from a folder with a selected row; phone actions always target the visible
folder, while desktop selection retains its existing column targeting.
