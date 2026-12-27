# Telephone transfer and generated text history

The selected team's Calls surface owns transfer and post-call history. The
call row is the entry point. The API is wired by `registerPhoneCallRoutes`;
the integrated Calls UI must expose these actions in the same release.

## Browser responses

Under `/api/v1/comms/voice/telephone`, the calls list, monthly usage, call
history and the place, end and transfer commands return JSON records directly.
Each browser operation opts into `directResponse` with its record schema. The
profile and verification routes keep their usual `{ data }` responses. Keep
the two formats distinct in fixtures. Wrapping a calls record a second time
once made testing pass while every real visit retried and showed an error.

Visit Settings → Profile with a seeded completed call. The profile and call
list can start together. Expect one calls read, no retry or failure alert and
a working Call history button. History loads only when opened. Check monthly
usage in Admin → Phone numbers → Calls against the same record. Use the local
telephone fixture for all actions that would place, transfer or end a call.

## Phone number directory

For two numbers on one messaging service, expect one service lookup and one
membership lookup per directory read. Both start together. Check that another
team's number stays out of the team and acquisition views, even if it belongs
to the same service. Destination choices still belong to individual numbers.
The organisation and team directories use the API's original sign-in proof
when looking up personal owners in the corresponding live roster. Test
missing proof separately from a directory without personal owners, which
needs no member lookup.

## Generated text and privacy

`GET /api/v1/comms/voice/telephone/calls/:callId/history` requires current selected-team
membership and the call's participant: the UOA caller subject for inbound calls,
or the frozen initiating UOA subject for outbound calls. Team management alone
does not authorize private conversation text. Legacy outbound calls without a
frozen initiator fail closed. No UOA profile fields are copied.

The response has `id`, `status`, `startedAt`, `endedAt`, `entries`, `transfer`,
`truncated`, `callerTranscriptAvailable: false`, `playbackVerified: false` and
`transcriptKind: "assistant_generated_text"`. Entries contain `id`, `text`,
`receivedAt`, `role: "assistant"` and `source: "ledger_openai_audio_transcript"`.
Ledger's final assistant audio-transcript events are stored once per provider
item/content index. A conflicting replay cannot overwrite the original. Caller
ASR is absent. Generated text may include audio interrupted before playback;
it must not be labelled a complete conversation transcript or verified speech.
Human speech after transfer is not recorded or transcribed. No synthetic summary
is made from the missing half of a conversation.

## Explicit human transfer

`POST /api/v1/comms/voice/telephone/calls/:callId/transfer` accepts an E.164 `to` and UUID
`idempotencyKey`. It requires the selected team's management authority; personal
numbers additionally require their current UOA owner. The response is
`{id,to,state,status,billingState,deadline,createdAt}`. One transfer is admitted
per parent call. Another destination or key returns 409. Repeating the same key
reports the existing attempt and never redials after dispatch was claimed.

Before redirecting the existing Twilio leg, Nessie checks the active allocation,
agent grant, exact provider leg, domestic destination and current country dialing
permission. UOA issues a human-transfer grant for that destination, quotes the
non-streaming child, and reserves it against the parent's reservation and
conversation. The exact quote request is durable before reserve; reservation and
claim precede provider mutation. The original parent duration limit is reapplied
unchanged. The child Dial receives only the remaining parent time, with a five
second safety margin. Less than fifteen seconds at initial request refuses a
transfer. Transfers do not extend the parent call's prepaid reservation.

Twilio's signed `transfer-connect` webhook can consume that redirect once. It
rechecks live number/grant authority and the UOA dispatch state before returning
Dial TwiML. Replayed or invalid admission hangs up without dialing again. Both
legs retain their separate prepaid receipts. The model bridge stops on the media
stop event but does not hang up a leg owned by the transfer coordinator. A failed
transfer ends the call; it does not automatically restart AI or try another number.

Signed child progress and read-only parent-filtered provider lookup attach the
child SID. Recovery never follows provider pagination URLs or invents a child
from destination alone. UOA validates the child's parent SID when reconciling.
Lost redirect/claim responses retain uncertainty rather than create another leg.
The bounded recovery loop also ends known legs at their frozen deadline or on
failed live authorization, and revokes the one-use grant after settlement or
confirmed release. Missing provider evidence retains the financial hold.

Provider references: [Dial timeLimit and action](https://www.twilio.com/docs/voice/twiml/dial),
[Number progress callbacks](https://www.twilio.com/docs/voice/twiml/number), and
[Call update and child lookup](https://www.twilio.com/docs/voice/api/call-resource).

## Agent telephone voice settings

The web `test:e2e:agent-setup -- --telephone-only` journey uses the synthetic
Settings page. Open **About** → **Model** → **More options** with
`?scenario=settings&telephone-error=both&refuse=telephone`. **Retry** reads
the available models and the saved choice. Repeat with `telephone-error=models`
and `telephone-error=choice` to check that a successful read is left alone.
No write occurs until a voice is selected. Select `alloy` and expect the
refusal to restore `marin`. Select `alloy` again. The second write should
succeed, the error should clear and the control should show `alloy`.
This check needs no phone number, live call or external provider.

## Verification

Members can list their own inbound/outbound calls in the selected team. Managers
may additionally see metadata for inbound calls frozen as `team_member` while
the allocation is still shared. Historical personal calls do not become visible
to other managers after number reassignment. Outbound calls without a frozen
shared-ownership marker remain visible only to their initiating participant.

The Calls list supplies `historyAvailable`, the public `transfer` status,
participant subject, signed terminal duration and settled telephone credits.
The manager-only `GET /api/v1/comms/voice/telephone/usage?month=YYYY-MM` returns one
selected-team row per participant with call count, connected seconds, rounded
billed minutes per leg, settled phone credits and pending count. It does not
return numbers or generated speech. The UI resolves names from UOA's live
roster; private call history remains participant-only. Verify the current and
historical month, separate parent/transfer rounding, a missing duration,
settlement retries, team isolation and personal history denial. A duplicate
signed terminal callback can fill a previously missing duration for its same
sequence; a conflicting duration is refused.
The headless `@nessie/admin test:e2e:telephone-usage` journey runs against
`dev:sms-review` and checks the monthly row and the in-context number detail
at 390 and 1280 pixels.

Focused API coverage is part of `test:telephone`; regional provider requests are
in `test:voice-provider`. Run through Turbo with bounded concurrency and an
exclusive migrated `DATABASE_URL`. `test:telephone-lifecycle-db` checks real
concurrent transcript replay and the one-transfer-per-parent constraint. Tests cover transcript privacy/deduplication,
provider text provenance, remaining-time bounds, child receipt scoping, terminal
state ordering, signed callback admission and replay refusal. The bridge tests
also cover a call continuing into a successor Ledger session once one session's
responses are spent, including tool results and a hang-up during the changeover;
a call replacing its session before Ledger's 900-second lifetime instead of
ending; the three warning beeps a minute before the funded end, held until the
agent's sentence has played; and the one-response goodbye session, told why the
call ends, played before the hang-up that records `endedFor`.
`test/phone-call-funding.test.ts` covers the reservation rungs: the longest call
while credits cover it, stepping down and marking `creditLimited` on
`BILLING_VOICE_INSUFFICIENT_CREDITS`, refusing below 240 seconds as before, and
following a UOA policy that quotes only shorter calls.

This implementation has not placed a real call. Live parent cutoff retention,
child Dial timing, signed callbacks, missing-stop reconciliation, UOA invoice
settlement and database migration/concurrency require integrated acceptance.

### 21 October 2026 verification checkpoint

Maxis passed frozen offline installation, Prisma generation, scoped ESLint,
migration immutability lint and the changed team-admin build. The direct API
`test:telephone` command passed 53 tests with no skips. The Turbo provider gate
passed 12 unit tests but failed its required database test because no exclusive
pgvector database was available. The new lifecycle database concurrency test is
written but unexecuted for that same reason.

Full API typecheck reported no errors in lifecycle changes, but failed in worker
context modules because the cached private `@deep/agent` package lacks generated
declarations. The API Turbo test gate stopped at that same worker-build
prerequisite; the 53-test result is the direct package run, not a green Turbo
gate. No live routing, human transfer, caller recording or paid provider call
was performed. The migration was parsed/generated but not applied to a database.

## Telephone session authority

Number selection records the configuring person's authority on the directional voice grant. To use an older grant that lacks this proof, its original authorizer must confirm the number again. The call checks their current team management rights, the allocation, the reserved grant and the caller's admission. A guest uses the tools allowed for that caller.

The media session, replacement Ledger sockets and tool calls use the phone call ID to find the same Trigger delivery. Replacing the caller, number, grant, binding or destination invalidates that delivery. The telephone bridge tests use synthetic sockets to observe provider connections and tool executions.
