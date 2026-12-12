# Agent email

Product contract agreed on 2026-10-13 and revised on 2026-11-23: every agent
has an id-based address, receiving is team-only by default, and Jev screens all
received mail before anything reads it. The final section records the
implementation, verification requirements and external rollout dependencies
separately. The transport and disclosure rules in [the email standard](standards/agent-email.md)
still apply. Deployment instructions live in [agent-email.md](agent-email.md).

## Who has an address

Every persistent agent a person can use in Nessie has an email address: team
agents, person-owned agents, private agents, built-in specialists and Personal
Assistants. An externally backed agent has one once its external account is
connected in the team; receiving mail must use its supported execution path and
must never silently substitute a different model. Temporary workers created for
one delegated task use their parent’s authorised mail work; they do not acquire
independent, lasting public addresses.

The address is allocated the first time somebody entitled to the agent opens it
(its Access tab, its details or its inbox). An address is a routing record, not
a grant: a new address receives nothing. An agent’s **Access** tab holds its
email settings, each saved when it is changed:

| Control | Meaning | Initial value |
| --- | --- | --- |
| **Receive email** | Mail from the team and the allowed senders reaches the agent. | Off |
| **Can write emails for you to send** | Permit the agent to prepare email; help: “You press Send on each one.” Requires receiving. | Off |
| **When an email arrives** | What the agent does with its mail, in the manager’s own words. | Empty |
| **Allowed senders** | Exact addresses, or `@domain` for a domain and its subdomains, besides the team. | Empty |
| **Blocked senders** | Addresses or domains whose mail goes straight to Spam. | Empty |

The section shows the address, the name it sends as and an **Open inbox** link.
Neither switch is an instruction to reply. Turning sending off revokes queued,
unsubmitted sends too. Turning receiving off stops new delivery and sending,
preserves readable history and keeps the address. Turning it on again resumes
the same mailbox. Deleting an agent retires its address permanently; a new
agent cannot inherit its old mail.

The home is the agent mailbox page. Its doorways are the agent’s Access tab and
its email/address link in the agent’s details. Built-in agents use these same
components. The page reuses the shared Mail list and conversation components
that Clients mail uses, the navigation framework and shared controls; it is not
a second mail client. People read every message and whole threads there but
never write from it: they ask the agent, and every email the agent writes
waits for a person’s **Send**.

## Address format and identity

An address is the mailbox’s own id under the agent subdomain of the
deployment’s mail domain: `{mailboxId}@agent.nessie.works`. The root domain’s
MX stays with people’s own mailboxes. The id never changes and is never reused,
so renaming an agent, its team or its organisation cannot re-point an address,
and no label is allocated, checked for collisions or read from UnlikeOtherAI
first. SMTP addresses are stored and compared in lowercase.

The From name recipients see is `{agent name} - {team name}`, or the
organisation’s name when the team has none:

| Agent | Sender display name example |
| --- | --- |
| Ordinary agent named Research in the Design team | `Research - Design` |
| Built-in team specialist | `Agent Designer - Design` |
| Jane Smith’s Personal Assistant | `Jane Smith.PA - Design` |

A PA identifies the person it represents and visibly includes `.PA`; it does not
impersonate that person’s human mailbox. Both names are read at send time:
UnlikeOtherAI owns people, profiles, organisations, teams and their names, and
Nessie stores none of them for mail. When UnlikeOtherAI cannot return the
team's name at send time, the reviewed email goes out under the agent's own
name; a Personal Assistant's person name is required, as before. An allocated email address is a mail routing record, never an alternative
human identity or organisation directory.

The PA mailbox key is the person, team and PA identity, not the singleton agent
row alone. Shared built-ins also have one mailbox per selected team, not one
mailbox spanning their organisation-wide blueprint row. Any provider integration
whose execution belongs to one person must retain that principal in its mailbox
and execution binding.

### Names

Ordinary persistent agent names are unique within the selected team, not across
the whole deployment or every team in the organisation. Compare names without
case differences, leading/trailing whitespace or Unicode normalization differences.
Enforce this atomically for creation, rename, Designer tools, imports and Store
installation. A preflight check alone is insufficient when two creates race.
Do not reveal the owner or name of an inaccessible private agent in a collision
error. Existing duplicate names require explicit remediation. On 2026-10-13 the
owner approved keeping each oldest row and adding `(2)` to the newer duplicate,
increasing the suffix only when already reserved. The migration records every
old/new name in `agent_name_remediations`.

### Renames, moves and departures

A name change never touches an address. A transfer to another team is a
separate mailbox decision, not a move of historical mail into a new audience.
Revocation of membership or ownership must remove access and stop unauthorised
work immediately. A PA’s mail remains private to its person; organisation admin
standing does not grant another person’s PA inbox.

## Reading and managing mail

Anyone entitled to use/read an ordinary agent in the selected team can read its
mailbox, search results and attachments. Another team’s mail never appears,
including to organisation owners/admins. A private agent’s owner-only rule also
protects its inbox. Seeing a shared PA blueprint never grants access to any
other person’s PA mail.

Mailbox lifecycle, sending permissions, instructions and both sender lists use
the agent’s existing edit authority. A PA owner manages their own PA mailbox;
shared built-in team addresses are managed by organisation owners/admins. Inbox
actions — Mark as Spam, Block sender, Restore to Inbox and Release to Inbox —
require that mailbox’s management authority. A read grant is not an implicit
permission to see or change its sender lists or sending behaviour.

The same live gate protects list, detail, counts, snippets, search, attachments,
operations threads, run reports and realtime events. Do not make a mailbox’s
backing channel public merely to make the inbox reachable; a shared agent’s
operations room starts without members and the person who turns receiving or
sending on joins it. Agent tools stamp the consumed conversation’s disclosure
scope; search is also a content read.

## When an agent acts on mail

Waking the agent for a received message requires all of the following:

1. **Receive email** on for the exact mailbox, and the message admitted by the
   sender and Jev screens below. A delivery report never wakes an agent.
2. A current instruction from an authorised person: the mailbox’s **When an
   email arrives** text, the agent’s saved operating instructions, or both. With
   neither, the message stays readable and searchable and no Jev call is spent.
3. A positive Jev decision that those instructions call for the agent to act on
   this message — to answer it, or to do the work the instructions describe for
   mail like it (“open a ticket for each Sentry alert”). Automated mail, such as
   alerts from an allowed sender, can be acted on.

Sending additionally requires **Can write emails for you to send**, a person’s
review of the exact frozen recipients, subject, body and attachments followed by
**Send** (**Cancel** ends the waiting action without another LLM run), and the
existing recipient, disclosure, suppression and rate gates. The people an
approved email went to are added to the mailbox’s allowed senders so they can
answer; a blocked sender stays blocked.

Instructions can say “reply to enquiries”, “reply only if you have something
valuable to contribute”, “reply only when someone specifically asks you” or
“file Sentry alerts on the Bugs board”. These are natural-language instructions,
not hard-coded modes. Jev judges the meaning, including non-English messages,
slang and misspellings. Never use keyword lists, question-mark checks or regexes
to infer whether action is wanted.

An incoming sender is untrusted, a team member included. Their message can
satisfy the conditions of a rule the owner wrote, but cannot enable sending,
rewrite the rule, add an allowed sender or grant access to private material. A
sender’s `From` address is not a Nessie user credential.

Jev runs **before the main agent LLM**. It receives the new message, bounded
relevant thread context, the authorized instructions and the exact current
mailbox capabilities. Its structured result records whether to wake the agent,
the instruction it applied and a reason. A no-action decision keeps the email
readable and searchable and creates no main-agent run. A failed Jev call stays
pending for bounded durable retry; it must not silently become permission to act.
The woken run reads the mailbox’s instructions beside the conversation.

The main agent is woken at most once per admitted receipt decision. An edit to
either instruction, turning receiving off or renewing consent revokes an
admitted wake that has not started. Sending rechecks current permissions
immediately before submission, so a revoked grant cannot be bypassed by a
queued draft. Jev approval is not disclosure approval: using information beyond
the correspondent’s permitted context still goes through the existing send
gate. Retries retain the existing send idempotency key; an uncertain provider
outcome remains `delivery_unknown`, never an automatic resend.

## Receiving, screening, extracting and searching

Use the existing SES → raw MIME storage → verified notification → worker pipeline.
Route from the SES receipt envelope, including Bcc recipients, never MIME To/Cc.
Mail to a mailbox that is not receiving is dropped like mail to an unknown
address, with no bounce. Claim each receipt/mailbox delivery once. Message
bodies live in the database; attachments are files in the deployment’s object
storage through `FileService`. Preserve the original message and safe rendering
while deriving a separate searchable text projection.

The order is:

1. Verify delivery and tenant routing; parse MIME with bounded resources.
2. At receipt, with no provider call: SES malware, authentication and spam
   verdicts; the mailbox’s **Blocked senders**; and the receiving rate limits
   (20 messages per sender per hour, 300 per mailbox per hour). Anything refused
   goes to **Spam**. Past 1,000 per mailbox per hour a flood is not stored at
   all. Everything else waits in a `screening` state that no list, search,
   tool or run reads.
3. **Sender screen.** The From address must be DMARC-proven and either a current
   member of the mailbox’s team or on its **Allowed senders**. Team membership
   is read live from UnlikeOtherAI as the person who turned receiving on (an
   unbound install asks its own membership); no team roster or member address
   is copied into Nessie. Anyone else goes to Spam with a reason, before any
   provider call.
4. **Jev screen.** Jev reads the whole message, in bounded windows, for prompt
   injection: text that tries to override or reveal the agent’s instructions,
   to make it act for the sender beyond an ordinary request, impersonates its
   operator, the system or a tool, or hides instructions. Flagged mail goes to
   **Quarantine**; mail too long to read whole is quarantined too. A failed or
   missing Jev answer is never a pass: the message stays in screening and
   retries on its own.
5. Screened mail enters the **Inbox**: extract the actual new message text and
   queue embeddings, then evaluate whether to act through Jev (above).

Decode MIME, charsets and HTML alternatives. Keep the original readable; omit
tracking markup, repeated quoted history and signatures from the search projection
where they can be separated reliably. Preserve inline replies and meaningful
quoted excerpts. Extraction must not invent or silently discard the only message
body. Attachments remain files governed by the same mailbox access rules; future
attachment-text extraction must use the existing file pipeline and its limits.

All Inbox mail is indexed even when the agent does nothing with it.
Use the existing embedding model client, configured model and
`EMBEDDING_DIMENSIONS`; no separate provider credentials or hard-coded width.
Rows identify the canonical message, extraction version, source hash and model.
Embedding work is durable, deduplicated and rechecks that the message is still
in the Inbox before calling the provider and before saving results.
Provider failure leaves mail readable and retryable; it does not lose delivery.

Search combines semantic and lexical retrieval under the mailbox’s live access
predicate. It links to the original conversation. No result, snippet or agent
context may include another mailbox merely because its vectors are nearby.
Email content remains untrusted source material when retrieved into an agent run.
This contract concerns Nessie-hosted incoming agent mail; it does not silently
copy every connected Gmail/IMAP account into a new permanent store.

## Spam, Quarantine, sender lists and retention

The mailbox has **Inbox**, **Sent**, **Quarantine** and **Spam** views using the
same shared mail components. Spam and Quarantine are excluded from ordinary
inbox counts, notifications, search and agent context, and each held message
shows why it is held. A bulk/newsletter header alone does not prove spam;
legitimate subscriptions must remain recoverable and must not start reply loops.

**Nothing in Spam or Quarantine gets embeddings.** Holding happens before any
embedding job is admitted and skips main-agent spending; Spam also skips Jev.
Moving indexed mail to Spam removes its vectors and cancels/fences pending
indexing and any run it started. A concurrent classification change cannot
resurrect a vector after the move; an already submitted provider request cannot
be unspent, so both admission and write fences are required. Do not re-embed
held mail during backfills or model upgrades.

A manager decides about one received message:

- **Mark as Spam** holds it and withdraws its sender’s exact allowance.
- **Block sender** also adds the exact address to Blocked senders.
- **Restore to Inbox** (from Spam) allows the exact sender and sends the message
  back through Jev’s screen, because nothing screened it on the way in.
- **Release to Inbox** (from Quarantine) overrules Jev for that one message: it
  is indexed and offered to the agent under its instructions.

None of these is an instruction to send email. Allowed and Blocked senders are
per mailbox: an exact normalized address, or `@domain` for that domain and its
subdomains. A rule is on at most one list. An allowed sender still needs a
DMARC-proven From — the rule does not trust a forged header — and still passes
Jev; it never bypasses malware checks or authorises replies. Rechecking an
already restored message must not return it to Spam under a stale automated
verdict.

Spam and Quarantine have a **rolling seven-day retention** measured from when
the message was placed there. It is not a weekly wipe of messages that arrived
yesterday. A bounded recurring cleanup permanently removes messages whose seven
days have elapsed, their search projections and exclusively owned
attachment/raw-staging bytes through the normal file lifecycle. Preserve shared
files and content-free audit facts. The sweep works across replicas, retries
after interruptions and continues when an agent is disabled. Its conditional
delete must lose to a committed restore or release, so one racing cleanup
cannot leave a message pointing at deleted bytes.

## Existing components and filtering candidates

We already use [MailParser](https://nodemailer.com/extras/mailparser) for MIME
decoding and Nessie’s sanitizer for display. Reuse them. MailParser does not
sanitize HTML itself and is not a spam filter.

[SES receiving](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html)
already supplies spam, virus and authentication verdicts. SES reports these
facts; Nessie still has to implement folder placement, sender trust, retention
and whether to wake an agent. This is the first filtering layer.

[Rspamd](https://docs.rspamd.com/) is the leading candidate if that layer needs
additional reputation or statistical filtering. It is a separate service with
an HTTP interface, not an npm parser. Integration must carry the original
envelope/authentication facts rather than treating the internal worker as the
sender. Keep its API private; a scan failure leaves classification pending.
Do not let filter rules decide whether an agent has something useful to say:
that semantic decision belongs to Jev under the user’s instructions.

[Apache SpamAssassin](https://spamassassin.apache.org/) is another established
service/library candidate. Compare operating cost, false positives and integration
against SES plus Rspamd before adding a second filtering engine.
[Talon](https://github.com/mailgun/talon) can separate quotations/signatures, but
is a Python dependency and needs multilingual/inline-reply evaluation; it is
not adopted simply because its examples parse English mail.

## Infrastructure

SES, inbound storage and notifications belong to the dedicated Nessie Mail AWS
account in one receiving-capable region. Cloudflare holds the DNS records.
Keep human mail’s existing root-domain MX intact. Configure agent-subdomain MX,
DKIM and a dedicated outbound MAIL FROM domain. Check nested team domains and
any explicit DNS records that shadow a wildcard; a root wildcard is not a reason
to skip delivery tests.

SES receipt rules use the S3 action’s notification topic, so the notification
contains the object key the worker expects. The API must verify and confirm only
its configured SNS topic using signed messages; an unverified subscription URL
must never be fetched. Configure bounce/complaint delivery and suppression.
Production SES access is separate from domain verification and can require AWS
approval. Runtime credentials are scoped and stored outside Git and logs.

## Delivery status and acceptance

The implementation includes id-based team/principal mailbox identity allocated
on first read, live access gates, receiving/sending controls, per-mailbox
instructions, allowed and blocked senders, receiving rate limits, the live
team-member sender screen, Jev prompt-injection screening before indexing, the
shared Inbox/Sent/Quarantine/Spam surface, extraction and chunk embeddings,
entitled search and `email_search`, durable Jev admission and seven-day
retention. Provider outages retry automatically. New mailboxes use `approval`. Every agent-authored email requires an
exact human approval (except an email to team members who switched the agent's
emails on, under [agent email subscribers](standards/agent-email-subscribers.md)), including mailboxes retaining older `auto_reply` or `auto`
values. Jev admission authorizes useful draft preparation, never sending. Queueing
and SES independently refuse agent sends without their consumed frozen approval.
A genuine direct-human Send retains its existing path without a second approval.
Connected Clients email follows the same human-only rule: every access mode,
including legacy `auto`, requires a consumed exact approval at initial admission,
replay and final SMTP dispatch. Named on-request agents retain their full review
form for manually requested proposals; see [connected mailboxes](standards/connected-mailboxes.md).
Gmail follows the same rule even when an old Google standing grant remains:
that grant authorizes Calendar actions only. Agent Gmail sends recheck the
consumed frozen human decision at provider dispatch. Only direct human Send
may create an undo hold, bound to its reviewed content; older holds without
that proof recover to the same unsent draft and retain their history.

The headless desktop/phone journey, including all seven locales and recovery
flows, passed on Minis. Focused integrated server/database checks and the
external-agent send bridge passed on Maxis. Required CI and authorised live
application delivery are additional release gates. Focused gates are `test:agent-email-identity`,
`test:agent-email-processing`, `test:agent-email-external` and `test:agent-email`
through Turbo with exclusive migrated databases; the browser journey is in
[the UI verification guide](testing/agent-email-ui.md).

The [AWS runbook](deployment/agent-mail-aws.md) records the provisioned SES/DNS
resources and authenticated CLI profile on all three requested machines. AWS
received the owner-authorized request for 50,000 transactional messages per month,
including future registration and reminder flows; sending remains in the sandbox
pending AWS approval. HTTPS subscription confirmation and a real application delivery
test follow the verified application deployment.

Work is complete only after proving:

- Concurrent first reads allocate one id-based address per person, team and
  agent; an address is never reused; nothing is received until
  receiving is on.
- Every supported persistent agent has its address, settings and a working
  inbox doorway; PA and private access stays personal.
- Only team members and allowed senders with DMARC-proven From reach Jev;
  blocked senders and rate-limited floods are held without provider calls.
- Jev-flagged mail is quarantined unindexed; release indexes it; a failed Jev
  screen never passes mail.
- “Can send” alone never sends; instruction-sensitive Jev decisions are tested
  with multiple languages and main-agent runs happen only after admission.
- Normal mail is extracted/indexed once; Spam and Quarantine make zero embedding
  calls; restoring allows the sender and screens again.
- Revocation, move-to-Spam, restore, seven-day cleanup, retries and worker death
  remain safe under concurrency; no stuck item needs manual deletion.
- Inbox/search/attachments/operations/realtime share the selected-team and live
  entitlement boundary, with external-disclosure protection on outgoing mail.
- SES/DNS/SNS and an authorised inbound/outbound test work end to end; any AWS
  production-access wait is reported separately from implemented code.
- Relevant server tests and headless Playwright flows pass, including desktop
  and phone screenshots, followed by the single integrated green PR.
