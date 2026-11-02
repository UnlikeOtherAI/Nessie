# Clients email replies

The Reply composer in a claimed email conversation has a ✨ icon button,
**Draft with AI**, in its toolbar beside the paperclip and saved replies, on
the row of **Send**; Send is labelled **Send** on every channel. Direct send
preserves the typed body, including leading and trailing whitespace, and uses
the existing reply delivery path. Notes and non-email channels have no Draft
with AI. While a draft is being prepared the toolbar hint reads "Drafting…".

Draft with AI uses the current email stream's recent conversation and the person's
typed brief (if any) to prepare plain-text reply content. It makes one bounded,
attributed call through the deployment's shared model client, with no tools or
mail send. It leaves assignment and automatic-reply settings unchanged. The
route checks selected-team access, reply entitlement, assignee, current inbound
message and revisions before inference and again before returning content.

The generated reply opens in a dialog titled **Email draft**, holding the
shared chat email form (`MailDraftForm`, built from `AgentCardBlocks` and
`ChatCardShell`). From, To and Subject name the
existing reply context; Message is editable. Send uses the existing human
reply route with the draft's original revision and message reference. A newer
customer message or lost authority cannot silently retarget an old draft.
Cancel drops the generated draft and keeps the original brief. Closing and
reopening preserves edits through the scoped draft primitive, including after
a reload. Generating or editing a reply never sends it.

Server/schema coverage is in `comms-email-draft-postgres.test.ts` and the schema
contract tests. Run the API gate through Turbo with an exclusive migrated
`DATABASE_URL`: `pnpm exec turbo run test:clients-email --filter=@nessie/api
--concurrency=2`. The focused headless UI journey is
`pnpm --filter @nessie/admin test:e2e:ai-email`, using the worktree's resolved
ports. It checks exact direct text, drafting with and without a brief, editing,
reload recovery, human Send, cancellation and failure retention at 1280, 390
and 320 px, plus, in all seven locales at 320 px, that Draft with AI sits in
the unfolded toolbar on the row of Send and to its left.
`COMMS_SHOTS_DIR` preserves screenshots outside the worktree.
