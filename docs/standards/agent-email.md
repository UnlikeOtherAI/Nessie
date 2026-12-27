# An agent's mailbox is its own store

The expanded product contract for every persistent agent's id-based address,
receiving/sending controls, team-only receiving, Jev screening and admission,
searchable mail and seven-day Spam and Quarantine retention is [emails.md](../emails.md). Its delivery section
records the current verification and rollout status.


- **An agent's mailbox is its own store, and everything about it is
  structural.** Hosted agent email (`{mailboxId}@agent.nessie.works`, Amazon SES
  integrated directly, off unless four `NESSIE_EMAIL_*` variables are set) keeps
  mail in `email_messages` rather than `Message` rows, with a private backing
  channel per mailbox and one thread per conversation as the
  operations room. Four invariants carry it, each closing a fail-open: inbound
  **routes on the SES receipt envelope**, never the sender-written MIME headers,
  which omit Bcc and can name another tenant; delivery is **claimed once on the
  receipt id in the same transaction that queues indexing and admission**, so an SNS retry
  cannot double-send or double-spend, while the forgeable `Message-ID` stays a
  threading index that degrades to a new conversation; **receipt delivery queues work rather than waking a run**: SES spam, malware
  and authentication failures, blocked senders and rate-limited floods enter
  Spam before provider calls; everything else waits in `screening`, read by
  no list, search, tool or run, until the sender screen (a DMARC-proven team
  member read live from UOA, or an allowed sender) and Jev's prompt-injection
  screen move it to the Inbox, Spam or Quarantine — a failed screen is never a
  pass; only Inbox mail is indexed, and it crosses durable Jev admission against
  current authorized instructions (the mailbox's own and the agent's) before
  any main-agent run, DSN mail never; and **sending is gated structurally in
  `email-send-gate.ts` through `forceApproval`**, not in `PolicyRule` rows,
  because `evaluateToolInvokePolicy` defaults to allow and seeds no send rule —
  a policy-only gate would be absent wherever nobody configured one. Every
  agent-authored email needs a human Send decision, including legacy automatic
  policies. The gate also names the sources whenever a run consumed
  anything beyond the conversation it is replying in, the room it runs in and
  the agent itself — measured against the recipient, never the room. The
  room's organisation, project and team imply the room's readers, not somebody
  outside Nessie, so a team knowledge space or a team connector such as
  DeepCRM, read in the mailbox's own team, still asks; implying them, as the
  in-room reply basis does, let an `auto_reply` mailbox mail team material out
  unasked. `sourcesBeyondOutsideRecipient` (`disclosure-basis.ts`) is the one
  definition, and the connected-mailbox and Gmail approval cards name their
  sources with it. **A conversation is its own audience**: reading one stamps
  `email_conversation:{conversationId}`, and only the listing, which names
  every correspondent, stamps the mailbox-wide `email:{mailboxId}`. The
  answered conversation's scope must stay implied — by its own operations
  thread and by a reply into it — as must the room (memories of earlier
  conversations carry its scope) and the agent (its own documents enter every
  run), or every reply deadlocks. Nothing else in the mailbox is implied: a
  new conversation implies none, and the thread implies no other
  conversation, because the next run answering it reads the run reports back
  as history and an unstamped one would carry another correspondent's mail
  into a send with no provenance left. One mailbox-wide scope for every read
  once made each conversation look like the one being answered, so a run
  woken by one correspondent could mail that correspondent another's
  conversation under `auto_reply` (`worker/test/email-send-gate.test.ts` pins
  both halves through the real readers). Another public room's messages,
  names or files and an organisation-installed connector's output restrict
  nothing in the room, so they carry no basis scope; the sink records them
  apart as organisation-wide reads, the gate reads that lane beside the basis,
  and they ask too ([disclosure-boundaries.md](disclosure-boundaries.md) →
  "Organisation-wide reads"). The mailbox's own backing room is private and
  remains exempt as the room above must be; the lane is not persisted, so a
  checkpoint continuation does not inherit it. `email_send` accepts stored
  `attachmentIds` (10 files, 25 MiB total). File admission stamps provenance before
  the send gate; pending exports may be read only by their generating agent in
  the receipt's team. `email_read` lists admitted message files. Outbound files
  are frozen with the exact draft and copied through FileService into accounted,
  email-owned snapshots before the message is queued. Interrupted preparation
  resumes missing copies without making the email dispatchable early.
  A send is `queued` → conditional `sending` → `sent`, with an
  ambiguous outcome parked at `delivery_unknown` and **never retried** — a retry
  is a duplicate in someone's inbox, and a sweep resolves a claim whose worker
  died so it cannot sit in `sending` forever. That claim stops one ROW being
  sent twice; what stops two ROWS existing is `EmailMessage.sendKey`, the tool
  call's own `{runId}:{toolCallId}`, because a replayed run re-issues the same
  call. Suppression and the hourly cap are enforced **inside** the queueing
  write rather than beside it — a check a caller must remember is a check a
  caller can forget, and counting outside the transaction let two concurrent
  runs both pass the last slot. An email attachment asks the same
  agent-visibility question the mailbox reads ask, so the byte surface and the
  conversation surface close together. An address is the mailbox's id and is
  never reused; there is no route that removes an agent's address. Details: `AGENTS.md` → "Agent email"; plan:
  `docs/plans/2026-09-02-agent-email.md`; AWS setup: `docs/deployment/configuration.md`.

## Detail

Every persistent agent has its own address
(`{mailboxId}@agent.nessie.works`), allocated on the first entitled read with
receiving off. People can include it in a thread; replies
require sending permission and current authorized instructions and explicit human approval of the frozen draft. **Amazon SES is integrated directly** — the
deployment's own account sends and receives, an address is unique per
deployment, and the feature is OFF unless four `NESSIE_EMAIL_*` variables are
set (partial configuration is *named*, never degraded). Mail is **its own
store**, not `Message` rows; shared agents get a private operations channel,
while PA/private/external inboxes reuse their existing personal home. Each
mailbox uses one `Thread` per `EmailConversation` —
the *operations room* for run reports and approval gates, while
`/admin/agents/:agentId/mailbox` is the mail itself. Invariants:
above (the plan's single `email:{mailboxId}` read scope is superseded by the
per-conversation scope stated there); plan and build detail (the
`forceApproval` send gate, the rendered-draft approval route, attachment
linking):
this standard and [deployment configuration](../deployment/configuration.md#agent-email-amazon-ses). Model A of that plan
— an agent operating an *existing* mailbox over Gmail or SMTP/IMAP, with no
interface — is deliberately not built.

Hosted mail extraction, consent renewal, folder fences and rolling retention
follow [the processing contract](agent-email-processing.md).

## Frozen sends and external agents

The server freezes exact recipients, subject, body, mailbox, conversation and
clean source versions before reviewing `email_send`. Public model arguments
cannot construct that binding. Approved continuations must present the original
arguments and exact proof; the send row, proof consumption and idempotent send
job commit together. `sendContext` stores only source/capability references.
When the mailbox uses the company signature, the frozen body already carries
it, with its HTML alternative ([email signatures](email-signatures.md)).

Admitted external-agent mail uses the existing exact personal MCP connection
and bounded untrusted email context. The product returns a proposed reply.
Nessie parks a frozen `email_send` draft for its personal owner's review; Jev
admission never authorizes disclosure of private product data. Approval resumes
that exact send without redispatching remote chat or entering Nessie inference.
Setup, authentication and failure notices remain in the operations conversation.

Source versions, Spam, admission and current selected-team/mailbox authority
are fenced at drafting, queueing and before SES. Opaque UOA reads are prepared
before row locks; consuming them rechecks local revocation without HTTP under
locks. Temporary identity-service unavailability remains retryable.

The focused server regression gate is `turbo run test:agent-email-external
--filter=@nessie/worker` with `DATABASE_URL` exported for a dedicated migrated
database. It checks recipient/source freezing after new clean and Spam mail,
forged model bindings, exact proof consumption, one-row/one-job retries, source
revocation before queue and SES, and external owner approval without inference.
The existing external-chat suite checks its unchanged personal connection and
provider-error boundaries. No browser suite is added to CI.

Frozen ordinary-agent draft previews preserve the existing approver gate: a
pinned steward alone can read them, or an unpinned request falls back to a live
selected-team organisation owner/admin with mailbox access. The binding's
requester identifies source authority and need not be the reviewer. External
product drafts remain pinned to the exact personal mailbox principal.

If the approval request itself fails to load, the conversation card offers
Retry. This reads the request again without submitting a decision. The card
withholds the email, the accompanying message and all decision controls until
the read succeeds. An expired request stays closed on retry.

On a Gmail draft card, approving with a rule first saves the rule, then
approves the current draft. Both steps share one busy state across the
duration picker and all answers on web, iOS and Android. A refused rule
leaves the request unanswered and restores the controls.

Attachment selection is frozen in the same server-only draft as recipients and body. Approval and replay compare exact IDs, filenames, MIME types and SHA-256 digests; SES checks the durable manifest and the accounted snapshot bytes. The original email source generations and current mailbox grant are checked before preparation and again immediately before sending. Disable or retirement also cancels known-unsubmitted preparation rows, so re-enabling cannot revive them. Snapshot storage interruptions retry the durable job without duplicating copies, proofs, or sends.

## Every agent email is reviewed

The one exception is an agent's email to the members of its own team who
switched its emails on, when everything the run read is something each of them
may read in the team: [agent email subscribers](agent-email-subscribers.md).
Everything below is about every other email.

`email_send` always parks the exact server-frozen draft for human Send/Cancel,
including older mailboxes whose persisted policy is `auto_reply` or `auto`.
Jev admission and sending capability authorize preparing a useful reply, not
submitting it. Queueing requires the consumed exact approval; SES rechecks that
approval, source generations, access and attachment bytes. Agent-authored legacy
rows without a frozen reviewed draft cannot reach the provider. Genuine direct
human sends retain their existing provenance and need no second approval.

The in-thread hosted draft reuses `MailApprovalForm` and its entitlement-scoped
preview endpoint. Its bounded attachment selection is read through the ordinary
selected-team file ACL and compared against frozen names, types and byte hashes.
A missing, removed, unreadable or changed file makes the complete preview
unavailable; the form cannot approve an incomplete email. Preview and Download
reuse the existing authorized attachment viewer. Cancellation uses the existing
terminal tool-approval rejection path, with no continuation, fresh inference or
additional acknowledgement chat row. Pending and expired review messages use the existing versioned
localized notice envelope. They name the email and the human decision, never
tool identifiers or internal disclosure-scope IDs.

Focused processing/external gates cover legacy-policy approval, zero unapproved outbound rows, provider refusal and
reviewed replay. The local-only agent-email browser journey covers the canonical
form at desktop and phone widths.

## Scope and verification

Hosted agent email keeps mail in its own tables with one backing channel per
mailbox; routing, claiming, waking and the send gate are all structural.
Read [the product contract](../emails.md) for identities, sending consent and Spam.
Focused server gates and the local headless inbox journey are linked from
[agent email UI verification](../testing/agent-email-ui.md).

## Screening received mail

Received mail is held in `screening` until `worker/src/control/agent-email/screening.ts`
decides it. The sender screen (`sender-admission.ts`) admits a DMARC-proven
From that is an exact or domain rule on the mailbox's allowed senders, or a
current member of its team read from the UOA roster as the mailbox's enabling
authorizer; an unbound install reads its own membership. No roster or member
address is persisted. Jev then reads the subject and the whole text in bounded
windows; a `prompt_injection` answer, or text too long to read whole, holds the
message in Quarantine. Processing claims, fences and retries are the same rows
and leases as indexing and admission (`processing-claim.ts`). Restore from Spam
allows the exact sender and screens again; Release from Quarantine is a
person's override for one message. Approved agent sends add their recipients
to the allowed senders inside the queueing transaction, never a blocked one.
The focused gate is `test:agent-email-processing` on `@nessie/worker`, which
includes `test/db/agent-email-screening.test.ts`.
