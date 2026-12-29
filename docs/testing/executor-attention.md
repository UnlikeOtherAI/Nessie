# Executor inventory and session evaluations

The permissions-review queue, its badges and the `test:e2e:executor-attention`
suite are retired. `test:e2e:computers-home` draws the Computers table beside
the real sidebar and checks that a row opens its computer from the keyboard;
`test:e2e:executor-pairing` covers the wired Add a computer dialog
([pairing](../executor-pairing.md#protocol-and-verification)).

`pnpm --filter @nessie/admin test:e2e:executor-lease` renders the real
composer, with the lease chip the launcher hook hands it, a reply panel's
composer with the chip scoped to its root (`?view=reply&root=`), and the
computer's own page on its Sessions tab, over runner-supplied API answers. It pins that the
holder sees "Minis · local apps · until HH:MM · End" beside Run on a computer
only once the composer opens (its at-rest height is the member's), that
another member asking about the same thread sees nothing, that End posts for
that lease and the chip goes, that a phone folds the chip into a dot and the
launcher dialog carries the lease and its End, that a room's launch — which
carries only in its own reply thread — puts no chip and no dot on the room's
composer but a chip with a whole End in that reply panel's composer at desktop
and phone width, and none in another reply thread's, and that the machine's
*Apps in use* list names agent, conversation, person and until when — or
says it may not — with End on screen at phone width. The machine scene also
checks the owner confirmation read, the Dev feature flag and both session
lists for Minis with only T3 enabled. Ending a lease may refresh those reads.
Other machines, unexpected writes and unscoped session lists fail the run.
Screenshots go to
`e2e/screenshots/executor-lease/`. Who gets which answer is the API's job and
is covered by `api/test/executor-lease-routes.test.ts`.

`pnpm --filter @nessie/admin test:e2e:executor-coding-sessions` renders the
real computer page on its Sessions tab, which lists the coding bridge's
sessions running now and earlier, over runner-supplied API answers. It pins
that each row names the title, its status in words (Working, Waiting for the
agent, Finished), why it stopped as a sentence rather than a categorical name,
the driving agent only when the reader may see it, the coding program and when
it was last active; that the pairing owner's Close posts exactly that row's
`{ownerKey, sessionId}`, reads "Closing…" at once and loses its button, and
that the row leaves Running now without a reload once a later answer no longer
carries it (the list is re-read every 20 s while a close
waits); that another administrator sees the same list with no Close and the
sentence saying who can; that at phone width every Close is on screen, and a
Close refused because the session already left the report shows the refusal
and loses its Close; and that a bridge the daemon did not ask says the
computer has not said yet which sessions are open, and reads no session
list. A ticket's own
session names its ticket as a link and "ticket work under Ondrej's standing
access", or says only whose access it runs under when the reader cannot read
the ticket's project. Screenshots go
to `e2e/screenshots/executor-coding-sessions/`. Who may Close, and which agent
a reader may see, is covered by `api/test/executor-coding-session-routes.test.ts`.

`pnpm --filter @nessie/admin test:e2e:tool-screenshots` renders the real
thought-process dialog on a live run and the real agent page Activity tab, its
tool log opened from the "Tool log (technical)" fold, with
the screenshot Kelpie really returned on Windows. It pins that a tool line shows
no thumbnail while its call runs and both once the next thought shows the call
returned (the dialog reads the full thought log again, once), that each
thumbnail comes from the thumbnail route when its ref has one and from the
original otherwise, that a press opens the original in the attachment viewer —
over the dialog in the blocking layer, where Escape closes only the viewer and
gives focus back to the thumbnail — and that the tool execution log shows the
same thumbnails on the call's card and none on the others, at 1280 px and at
390 px under a finger with no sideways scroll. Screenshots go to
`e2e/screenshots/tool-screenshots/` and join the executor upload. Which refs a
viewer is given is `api/test/tool-call-screenshots.test.ts`'s job.

No live run has yet taken a Kelpie screenshot of a real site through a real
executor and had the production model describe it. That is step 7 of the
local-apps live acceptance run
(verification.md),
which runs once every chapter has merged; until it has, a screenshot reaching
the model is proved only in parts, by fixture and scripted-inference suites.

Each flag adds its `admin/e2e/executor-<name>/index.html` as a Vite build input
and participates in Turbo's admin-build cache key. Ordinary release builds
leave these flags unset and omit the fixture entries. To verify the CI path
locally, build with the relevant flags and run the suites with
`NAV_E2E_ADMIN_MODE=preview`; the runners require `@vite/client` only in dev
mode. Dispatch Browser Suites for a branch with
`gh workflow run browser-suites.yml --ref <branch>`.
