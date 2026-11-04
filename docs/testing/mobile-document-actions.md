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
