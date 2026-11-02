# Agent email

Product contract agreed on 2026-10-13. The final section records the implementation,
verification requirements and external rollout dependencies separately.
The transport and disclosure rules in [the email standard](standards/agent-email.md)
still apply. Deployment instructions live in [agent-email.md](agent-email.md).

## Who can have an address

Every persistent agent a person can use in Nessie can have email: team agents,
person-owned agents, private agents, built-in specialists and Personal Assistants.
An externally backed agent can have an inbox too; receiving mail must use its
supported execution path and must never silently substitute a different model.
Temporary workers created for one delegated task use their parent’s authorised
mail work; they do not acquire independent, lasting public addresses.

Email is opt-in. An agent’s **Access** tab has two separate switches, each
saved when it is pressed:

| Control | Meaning | Initial value |
| --- | --- | --- |
| **Email address** | Allocate its address and enable incoming mail. Show the address and an **Open inbox** link here. | Off |
| **Can write emails for you to send** | Permit the agent to prepare email when its instructions authorise doing so; help: “You press Send on each one.” | Off |

Before the address exists, one field shows it as `[research]@design.acme.nessie.works`:
the proposed name is editable and the same address check that proposes it says
**Available** or **Taken** as the person types (a taken name comes back numbered).
A Personal Assistant's address follows its person's name and is shown, not typed.
The sending switch requires email to be enabled. Neither switch is an
instruction to reply. Turning sending off revokes queued, unsubmitted sends too.
Turning email off stops new delivery and sending, preserves readable history and
reserves the address. Turning it on again resumes the same mailbox. Deleting an
agent retires its address permanently; a new agent cannot inherit its old mail.

The home is the existing agent mailbox page. Its doorways are the agent’s Access
tab and its email/address link in the agent’s details. Built-in agents use these
same components. Use the existing Mail list and conversation components, the
navigation framework and shared controls; do not build a second mail client.

## Address format and identity

The confirmed base domain is **nessie.works**.

| Agent | Address example | Sender display name example |
| --- | --- | --- |
| Ordinary agent named Research | `research@design.acme.nessie.works` | `Research` |
| Private agent named Scout | `scout@design.acme.nessie.works` | `Scout` |
| Built-in team specialist | `agent-designer@design.acme.nessie.works` | `Agent Designer` |
| Jane Smith’s Personal Assistant | `jane.smith.pa@design.acme.nessie.works` | `Jane Smith.PA` |
| A second Jane Smith in Acme | `jane.smith.2.pa@design.acme.nessie.works` | `Jane Smith.PA (2)` |

The shape is always `local-part@team.org.nessie.works`, including an organisation
with only one team. An address must identify a team independently of who opens
it. A PA identifies the person it represents and visibly includes `.PA`; it
does not impersonate that person’s human mailbox. SMTP addresses are stored and
compared in lowercase; display names preserve the person’s spelling.

UOA remains the sole authority for people, profiles, organisations, teams and
their slugs. Read names and labels through UOA’s existing APIs. Do not copy
profiles, invent local password accounts, or add local organisation/team slugs.
Persist only stable UOA references and product-owned mailbox assignments,
reserved addresses and collision numbers. An allocated email address is a mail
routing record, never an alternative human identity or organisation directory.

### Names and collisions

Ordinary persistent agent names are unique within the selected team, not across
the whole deployment or every team in the organisation. Compare names without
case differences, leading/trailing whitespace or Unicode normalization differences.
Enforce this atomically for creation, rename, Designer tools, imports and Store
installation. A preflight check alone is insufficient when two creates race.
Do not reveal the owner or name of an inaccessible private agent in a collision
error. Existing duplicate names require explicit remediation. On 2026-10-13 the
owner approved keeping each oldest row and adding `(2)` to the newer duplicate,
increasing the suffix only when already reserved. The migration records every
old/new name in `agent_name_remediations`; it does not reuse a retired address.

An agent’s address local part is generated from its name, with a reviewable
preview before enablement. Normalize accents and separators for interoperable
ASCII addresses; retain the original display name. Distinct names can normalize
to the same local part, so address uniqueness is checked separately. Offer a
stable numbered suffix in that case. Names that cannot produce a usable ASCII
local part need a user-chosen address label. Reject invalid labels, overlong
addresses and reserved infrastructure addresses in the authoritative writer.

Personal Assistants are the deliberate naming exception: the underlying PA
blueprint is shared, but each person’s mailbox is separate. Allocate the PA
base label and collision number **within the organisation**, using the stable
person reference, so the same person keeps `jane.smith.2.pa` across its teams.
The first assignment has no number; subsequent collisions use `.2`, `.3`, etc.
before `.pa`. Allocate and reserve in one database transaction. Existing
assignments and retired addresses participate in collision detection. Never
renumber an existing person when someone leaves or joins, and never reuse a
departed person’s number for someone else. Two organisations may independently
have `jane.smith.pa`; their domains keep them separate.

The PA mailbox key is the person, team and PA identity, not the singleton agent
row alone. Shared built-ins also need one mailbox per selected team, not one
mailbox spanning their organisation-wide blueprint row. Any provider integration
whose execution belongs to one person must retain that principal in its mailbox
and execution binding.

### Renames, moves and departures

A name change does not silently break an address. The allocated address remains
reserved for the same stable identity; displaying a new profile name is a UOA
read. A deliberate address change may add a new canonical address with an alias
to the same mailbox, but it cannot reassign the old address to another person.

Team/organisation labels are also UOA-owned and may change. Incoming addresses
must remain bound to stable tenant ids, never be reinterpreted as whichever team
later claims a label. Maintain product-owned address reservations; reconcile a
new canonical domain with UOA before exposing it. Never rebuild routing ownership
from sender headers or mutable names. A transfer to another team is a separate
mailbox/address decision, not a move of historical mail into a new audience.

Revocation of membership or ownership must remove access and stop unauthorised
work immediately. A PA’s mail remains private to its person; organisation admin
standing does not grant another person’s PA inbox.

## Reading and managing mail

Anyone entitled to use/read an ordinary agent in the selected team can read its
mailbox, search results and attachments. Another team’s mail never appears,
including to organisation owners/admins. A private agent’s owner-only rule also
protects its inbox. Seeing a shared PA blueprint never grants access to any
other person’s PA mail.

Mailbox lifecycle and sending permissions use the agent’s existing edit authority.
A PA owner manages their own PA mailbox; shared built-in team addresses are
managed by organisation owners/admins. Inbox actions such as marking Spam or
restoring mail require that mailbox’s management authority. A read grant is not
an implicit permission to change its trusted senders or sending behaviour.

The same live gate protects list, detail, counts, snippets, search, attachments,
operations threads, run reports and realtime events. Do not make a mailbox’s
backing channel public merely to make the inbox reachable. Agent tools stamp
the consumed conversation’s disclosure scope; search is also a content read.

## When an agent replies

Sending requires all of the following:

1. Email enabled and **Can write emails for you to send** enabled for the exact mailbox.
2. A current instruction from an authorised person, either a direct request or
   the agent’s saved operating instructions.
3. For an incoming message, a positive Jev decision against those instructions.
4. A person reviews the exact frozen recipients, subject, body and attachments,
   then chooses **Send**. **Cancel** ends the waiting action without another LLM run.
5. The existing recipient, disclosure, suppression and rate gates.

Instructions can say “reply to enquiries”, “reply only if you have something
valuable to contribute”, or “reply only when someone specifically asks you”.
These are natural-language instructions, not three hard-coded modes. Jev judges
the meaning, including non-English messages, slang and misspellings. Never use
keyword lists, question-mark checks or regexes to infer whether a reply is wanted.

An incoming sender is untrusted. Their message can satisfy the conditions of a
rule the owner wrote, but cannot enable sending, rewrite the rule or grant access
to private material. A sender’s `From` address is not a Nessie user credential.

Jev runs **before the main agent LLM**. It receives the new message, bounded
relevant thread context, applicable agent instructions and the exact current
mailbox capabilities. Its structured result records whether to wake the agent,
the instruction it applied and a reason. A no-reply decision keeps the email
readable and searchable and creates no main-agent run. A failed Jev call stays
pending for bounded durable retry; it must not silently become permission to reply.

The main agent is woken at most once per admitted receipt decision. Sending
rechecks current permissions immediately before submission, so a revoked grant
cannot be bypassed by a queued draft. Jev approval is not disclosure approval:
using information beyond the correspondent’s permitted context still goes
through the existing send gate. Retries retain the existing send idempotency key;
an uncertain provider outcome remains `delivery_unknown`, never an automatic resend.

## Receiving, extracting and searching

Use the existing SES → raw MIME storage → verified notification → worker pipeline.
Route from the SES receipt envelope, including Bcc recipients, never MIME To/Cc.
Claim each receipt/mailbox delivery once. Preserve the original message and safe
rendering while deriving a separate searchable text projection.

The order is:

1. Verify delivery and tenant routing; parse MIME with bounded resources.
2. Apply spam, malware, authentication, loop and trusted-sender checks.
3. Put spam in **Spam**; stop before embeddings, Jev or the main agent.
4. For admitted mail, extract the actual new message text and queue embeddings.
5. Independently evaluate response eligibility through Jev when sending is enabled.

Decode MIME, charsets and HTML alternatives. Keep the original readable; omit
tracking markup, repeated quoted history and signatures from the search projection
where they can be separated reliably. Preserve inline replies and meaningful
quoted excerpts. Extraction must not invent or silently discard the only message
body. Attachments remain files governed by the same mailbox access rules; future
attachment-text extraction must use the existing file pipeline and its limits.

All admitted incoming mail is indexed even when the agent does not reply.
Use the existing embedding model client, configured model and
`EMBEDDING_DIMENSIONS`; no separate provider credentials or hard-coded width.
Rows identify the canonical message, extraction version, source hash and model.
Embedding work is durable, deduplicated and rechecks that the message still
exists outside Spam before calling the provider and before saving results.
Provider failure leaves mail readable and retryable; it does not lose delivery.

Search combines semantic and lexical retrieval under the mailbox’s live access
predicate. It links to the original conversation. No result, snippet or agent
context may include another mailbox merely because its vectors are nearby.
Email content remains untrusted source material when retrieved into an agent run.
This contract concerns Nessie-hosted incoming agent mail; it does not silently
copy every connected Gmail/IMAP account into a new permanent store.

## Spam, trusted senders and retention

The mailbox has **Inbox**, **Sent** and **Spam** views using the same shared
mail components. Spam is excluded from ordinary inbox counts, notifications,
search and agent context. A bulk/newsletter header alone does not prove spam;
legitimate subscriptions must remain recoverable and must not start reply loops.
Malware and authentication failures retain their distinct reasons.

**Nothing in Spam gets embeddings.** Spam filtering happens before any embedding
job is admitted. It also skips Jev and main-agent spending. Moving indexed mail
to Spam removes its vectors and cancels/fences pending indexing. A concurrent
classification change cannot resurrect a vector after the move; an already
submitted provider request cannot be unspent, so both admission and write fences
are required. Do not re-embed Spam during backfills or model upgrades.

**Restore to inbox** is one durable operation: remove the spam mark and expiry,
trust the sender for this mailbox, and queue message extraction/embedding.
Restored mail receives an embedding even when no agent reply follows. Restoration
is not itself an instruction to send email.

Trust is per mailbox and exact normalized sender address, not a blanket domain
or organisation allowlist. Future authenticated mail from that sender bypasses
spam classification for that mailbox. The rule does not trust a forged From
header, bypass malware checks, or authorise replies. Users can revoke a trusted
sender; explicitly marking subsequent mail from that sender as Spam removes
that trust. Rechecking an already restored message must not return it to Spam
under a stale automated verdict.

Spam has a **rolling seven-day retention** measured from when it entered Spam.
It is not a weekly wipe of messages that arrived yesterday. A bounded recurring
cleanup permanently removes messages whose seven days have elapsed, their
search projections and exclusively owned attachment/raw-staging bytes through
the normal file lifecycle. Preserve shared files and content-free audit facts.
The sweep works across replicas, retries after interruptions and continues when
an agent is disabled. Its conditional delete must lose to a committed restore,
so a restore racing cleanup cannot leave an inbox row pointing at deleted bytes.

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

The implementation includes team/principal mailbox identity, PA collision
assignments, live access gates, independent receiving/sending controls, the shared
Inbox/Sent/Spam surface, extraction and chunk embeddings, entitled search and
`email_search`, durable Jev admission, sender trust and seven-day retention.
Provider outages retry automatically; Spam restoration indexes without waking
a reply. New mailbox creation uses `approval`. Every agent-authored email requires an
exact human approval, including mailboxes retaining older `auto_reply` or `auto`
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

- Name/address collisions and concurrent enablement, including two identically
  named people and reuse across teams, cannot misroute or disclose mail.
- Every supported persistent agent has the two independent controls and a working
  inbox doorway; PA and private access stays personal.
- “Can send” alone never sends; instruction-sensitive Jev decisions are tested
  with multiple languages and main-agent runs happen only after admission.
- Normal mail is extracted/indexed once; Spam makes zero embedding calls;
  restoring queues indexing and persists sender trust.
- Revocation, move-to-Spam, restore, seven-day cleanup, retries and worker death
  remain safe under concurrency; no stuck item needs manual deletion.
- Inbox/search/attachments/operations/realtime share the selected-team and live
  entitlement boundary, with external-disclosure protection on outgoing mail.
- SES/DNS/SNS and an authorised inbound/outbound test work end to end; any AWS
  production-access wait is reported separately from implemented code.
- Relevant server tests and headless Playwright flows pass, including desktop
  and phone screenshots, followed by the single integrated green PR.
