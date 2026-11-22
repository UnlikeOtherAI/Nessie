# Clients shared email responder verification

Shared IMAP folder processing uses the same Clients responder and standing
endpoint grant. A folder action naming another agent grants nothing and cannot
create a second wake. Inbox No action leaves the separately configured Clients
responder in place; No action for other folders suppresses unattended body reads.
Current folder policy is checked again before queued inference.
Provider-observed Spam/Junk flags default to no action, with only an explicit
folder override for the existing responder permitting processing. Exact UID
range continuations retain their own cursor and leave the INBOX import state
untouched. Manual reads retain their ordinary scope.

The owning surface is **Clients → Channels → email channel → Agents**.
The Channels row and the connected mailbox's Clients enrollment doorway both
reach the same channel details. Configure a same-team shared agent, choose
**Drafts replies**, keep a live manager monitor and activate the channel.
Ordinary personal mail and `mailbox_send` keep their existing consent flow.
Ordinary Clients email always requires human Send, including legacy auto rows.
Only a fresh run durably bound to an intentional human Share answer may use that
answer in its original-customer reply without another Send; generic receipts,
ordinary cards and private PA consent cannot supply that authority. See
[the question continuation gate](clients-questions.md).

The Clients-only mailbox journey starts at **Add channel → Email**. The
member's Gmail fixture reaches the app-password form and obtains its own
restricted manager grant through enrollment. The PostgreSQL access test
checks directory, Inbox and direct-conversation reads with and without a
grant, then removes team membership while the grant remains. The ordinary
shared-mailbox test still checks team-visible reads.

Support draft approvals render the canonical read-only email form in the agent
conversation. `GET /api/comms/approvals/:approvalId/draft` resolves recipients,
subject and the full frozen body under the named human's selected-team and
current Clients access. Its exact argument fingerprint and source revision
must still match. Revoked grants or a changed conversation require a new
proposal. Reading a preview sends nothing. Send consumes the ordinary human
approval for that exact call; Cancel closes it without inference. An agent or
paired-agent credential cannot approve a Clients send.

The focused task on `@nessie/runtime` verifies the standing issuer's Ledger
attribution and transactional financial origin. Worker regressions cover draft
wakes, a preserved terminal failure on a normal new wake, zero SMTP for an
unapproved draft, an exact consumed human approval, and auto-to-draft revocation
at final dispatch. Approvals and messages in these checks are synthetic.

Run the focused database and protocol gate through Turbo, with a migrated
exclusive database and the hosted test encryption ring exported:

```sh
pnpm exec turbo run test:clients-email --filter=@nessie/worker \
  --filter=@nessie/api --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/agent-mail --concurrency=2
```

`worker/test/db/clients-email.test.ts` exercises trusted fresh arrival through
transactional intake, a durable agent wake, `clients_read` token issuance,
Clients structural send approval, actual SMTP framing on a local socket and
reply settlement. It proves duplicate delivery/replay, empty/short baseline
completion, sender-controlled old/future Date headers, imported history,
own sends, automatic mail, missing arrival/thread references, same-team/private
agent exclusion, read-only channels, grant revocation, human takeover and
ambiguous SMTP recovery, and a forwarded-copy-first intake that sends only
from the explicitly addressed mailbox. Fixture rows and wakes are removed by their own IDs.
The protocol tests prove bounded IMAP `INTERNALDATE` and loop-header fetches.
The API gate also covers channel access, mailbox intake/recovery and ordinary
mailbox-send approval, frozen Clients preview disclosure, changed source and human-only resolution. It runs after worker tests against the same dedicated database.

Run the rendered doorway/role journey locally and headless:

```sh
pnpm --filter @nessie/admin test:e2e:clients-email
```

It reaches email details from Channels, assigns Support, selects automatic
replies, changes to drafts for approval and screenshots 1280 px and 390 px.
It uses the existing shared channel component and mock server contract; this
is browser proof, not proof of production delivery. Browser tests stay out of CI.
For live draft-only acceptance, send fresh meaningful and marketing mail from
an external address after activation. Verify the model's draft or quiet outcome,
the full authorized email review form and zero outgoing replies. Do not approve
a live draft just to prove SMTP. The isolated protocol fixture covers explicit
human Send. Keep credentials and message contents out of the acceptance record.

## Explicit private Personal Assistant grants

The same focused gate covers the Account → Agents with access allow/revoke
write, actual mailbox discovery with a private user basis, denial to another
requester or administrator, no shared mailbox or other system-agent grants,
stale issuer rows and the grant/ownership-transfer row lock. Existing mailbox
send approval/durability and private presentation tests run alongside it.
The worker gate also exercises native app reach, private mail presentation and
content-free arrival receipts. Their shared mailbox fixture enforces the actual
live agent eligibility and per-connection grant queries, including PA owner and
grant issuer restrictions. A private account counts as native mail reach under
its user basis; foreign owners, missing grants, shared mail in another team and
narrowed catalogues do not. Native receipts and queued events retain only
structural replay references, with no sender, subject or body fields.
`pnpm --filter @nessie/admin test:e2e:mailbox-assistant-grant` is a local headless
journey through the production Account page at desktop and phone widths, using
HTTP fixtures to save and revoke the existing Personal Assistant switch. It
saves screenshots outside the checkout under `~/.nessie/testing/clients-email/`.


The same focused gate covers quiet mail outcomes and connected-mail read disposition.
Scripted model fixtures include Czech, French, slang and misspelled standing instructions;
they prove that only the structured model outcome controls delivery, with malformed judgement
preserving notification. Completion tests prove non-empty quiet status text writes no bubble,
reaction or rolling row while retaining the durable completion and outcome audit. Lifecycle
fixtures also prove text deltas are withheld for unattended mail while interactive streaming stays available. Presentation
fixtures prove no early Mail doorway is published, compose posts one actual canonical card
and a delivered compose decision adds no duplicate completion text. Canonical compose fixtures prove only the
server tool stores the content-free account/reply binding; generic card input cannot forge direct-send authority.
Shared compose doorways stay in the selected team even for a member of both teams; owner-private mail retains
its user scope. The API Mail form Send/Cancel journey verifies direct human send separately. Exact-UID IMAP socket tests prove additive
Seen, UIDVALIDITY and existence checks, and no STORE after a denied admission. Reply schemas reject missing
UIDVALIDITY for default INBOX, explicit INBOX and case-insensitive INBOX; changed epochs refuse before FETCH
in each folder, while RFC-only composition remains valid. Worker admission
fixtures enforce owner/grant/issuer/revision and selected-team predicates at the held row lock.
Database fixtures verify approval and automatic continuations resolve their exact initial trigger/delivery
and captured private owner or selected-team identity; the continuation cannot become a fresh
authority source or claim the receipt's unique dispatch slot. Missing, cyclic, oversized or
changed-principal ancestry refuses that authority. These deterministic fixtures verify orchestration and protocol; live provider/model acceptance
is recorded separately by the production test owner.

Fixture channels use canonical private assistant DMs or isolated standard-channel slugs, and
tool contexts carry the actual owning and selected team. Gmail compose includes an explicit
other-team denial before card publication. Spam intake persists a deduplicated content-free
receipt without queuing a wake; an eligible Inbox receipt separately verifies current-placement
fan-out, retry after metadata outages, and continuation fences after route or owner changes.
