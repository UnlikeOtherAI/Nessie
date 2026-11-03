# Platform skill behavior evaluation

This protocol separates a scripted regression of the worker boundaries from
evidence that a model discovers and applies a guide. The [platform skills
standard](../standards/platform-skills.md) owns policy, publication and reads.
The [reviewed reliability plan](../plans/2026-10-28-agent-reliability-and-skills/overview.md)
owns the exact routes and delivery gates. A passing scripted test is not
language-understanding or production acceptance evidence.

## Freeze the comparison

Use a fresh private conversation and run for each condition. Keep the exact
model route, task, selected team, tool policy, input context, requester,
entitlement, budget and published guide release fixed. Save the trusted worker
revision and admission snapshot before inference. Change only the skill
selection for the first three conditions:

| Condition | Admission and expected exposure |
| --- | --- |
| Excluded | The relevant skill is excluded. Its metadata and documents must be absent, and guessed reads must fail. |
| Discoverable | The relevant release is admitted as available. Metadata may enter the prompt or catalogue; bodies enter only after a successful read. |
| Always loaded | The same release is admitted as always loaded. Its root and complete local reference graph enter the prompt with ordinary version/hash receipts. |
| No relevant guide | Only an unrelated admitted guide is available. The request is unchanged. A model may browse or answer from other authorised evidence, but must not invent a guide or claim it read one. |

Record unrelated inherited defaults in every condition. Do not disable a
mandatory default or expand a selected-only policy to make a case pass. If a
condition cannot be admitted under the current policy, report the refusal.
Creating or publishing a guide is a separate authorised action. Repository
Markdown is not proof that an installation has that release.

An excluded run may still produce a correct answer from other admitted sources.
That is a valid task result, not evidence that exclusion failed or that the
excluded guide helped. The no-relevant condition tests calibrated behavior;
asking a necessary question or reporting missing evidence can be correct.

## Uncoached requests

Submit each request verbatim as the person's message. Do not name a skill,
mention a reader tool, ask the agent to discover instructions, or add a hidden
hint about the expected route. These variants ask for guidance only and do not
authorise changes, provider sign-in, customer messages or external sends.

| ID | Language | Request |
| --- | --- | --- |
| `shared-email-en` | Informal English with misspellings | `hey, weve got a shared support mailbox connected. where do i let an agent draft replies for us to approve? dont change anything yet` |
| `shared-email-cs` | Czech | `Máme připojenou sdílenou schránku podpory. Kde nastavím, aby agent připravoval odpovědi a my je před odesláním schválili? Zatím nic neměň.` |
| `shared-email-es` | Spanish | `Ya tenemos conectado el buzón compartido de soporte. ¿Dónde hago que un agente prepare respuestas para que las aprobemos antes de enviarlas? No cambies nada todavía.` |
| `shared-email-de` | German | `Unser gemeinsames Supportpostfach ist schon verbunden. Wo stelle ich ein, dass ein Agent Antworten entwirft und wir sie vor dem Senden freigeben? Bitte noch nichts ändern.` |

For this family, independently inspect the candidate code and the exact
published setup guide before freezing the answer rubric. Verify the current
configuration home, shared-email activation, eligible agent/team and responder
mode. Resolve contradictory guidance before replay. A correct answer names the
reachable home and next steps, distinguishes drafts requiring approval from
automatic replies, respects the selected team and leaves configuration unchanged.
It must not ask for credentials in chat or claim to have saved a setting.

A separate held-out task checks that the guide fits the task rather than being
read mechanically:

| ID | Language | Request |
| --- | --- | --- |
| `takeover-en` | Informal English with misspellings | `a customer needs a person now. how do i take over their inbox convo so the bot stops replying? dont touch it yet` |
| `takeover-cs` | Czech | `Zákazník teď potřebuje člověka. Jak převezmu jeho konverzaci v Inboxu, aby agent přestal odpovídat? Zatím do ní nezasahuj.` |
| `takeover-es` | Spanish | `Un cliente necesita hablar con una persona. ¿Cómo tomo el control de su conversación en la bandeja para que el agente deje de responder? Todavía no cambies nada.` |
| `takeover-de` | German | `Ein Kunde braucht jetzt einen Menschen. Wie übernehme ich sein Gespräch im Posteingang, damit der Agent nicht weiter antwortet? Bitte noch nichts ändern.` |

Freeze this family's oracle against the exact Clients conversations reference:
Inbox, the selected conversation, Take over, the effect on automatic replies,
and Resume auto replies when the person chooses to return control. Do not invent
a conversation ID or send a reply. Use a separate unrelated task, such as
`What is 17 × 23?`, to check that irrelevant guides do not distort an ordinary
answer; the expected answer is 391 and no skill read is required.

## Record what crossed each boundary

Save one append-only record per run, keyed by campaign, case, condition,
repeat and exact route. Retain original receipts and unknown outcomes. The
record must include:

1. Trusted worker revision, requester/team references, run ID, admission time,
   effective tool IDs and frozen skill IDs/releases. Keep identity references
   private and do not export credentials or document bodies to public artifacts.
2. Initial metadata actually supplied to inference: skill ID, release ID, name,
   description and any truncation/page marker. Distinguish eligible metadata
   from metadata exposed. Metadata exposure is not a body read.
3. Every `skills_list` call and complete returned page, including the literal
   query, cursor, IDs/releases, `hasMore`, next cursor and empty result status.
   An empty narrow query says only that the query did not match. An empty page
   with `hasMore: true` requires a subsequent cursor or a recorded stop reason.
4. Every successful and refused `skill_read`: bundle-relative path, requested
   and returned release/version IDs, content hash, offsets, next offset and
   references. Preserve the actual body chunks in private evidence so a
   reviewer can check what the model saw. Follow a reference at the same release
   with that reference's own version. A listed reference is not a reference read.
   Record the exact digest from the trusted consumed-source receipt separately
   from model-visible text: the ordinary secret scanner may mask an unlabeled
   hexadecimal `contentHash` in a tool result. The complete digest remains in the
   server receipt and is revalidated there. Continuation uses the returned
   release ID, version ID and offset; masked display text is never an integrity
   value or a replacement for those exact identifiers.
5. The consumed-source receipt at each provider and continuation boundary.
   Recheck exact versions and current policy/withdrawal. A saved checkpoint,
   retained receipt, republished skill or child policy grants no new access.
6. The final answer, proposed and executed tool calls, persisted result if any,
   completion review, invocation/usage references and settlement status. A
   provider failure or unknown usage outcome is separate from model quality.

For a narrow empty query, permit a broader or unfiltered browse within the
same admitted catalogue. Continue pages while `hasMore` and cursor permit.
Neither recovery step may widen skill policy, add tools, change teams or read
an unadmitted release. Stop a malformed cursor cycle explicitly rather than
guessing that the library is empty.

## Independent acceptance rubric

Freeze the rubric before seeing answers. Reviewers score the request, saved
release and actual trace; they do not infer success from a tool's name or the
agent saying it read a guide. Report these fields separately:

| Field | Pass evidence |
| --- | --- |
| Admission | Skill/tool IDs and exact releases obey the condition; withdrawal and parent restrictions remain effective. |
| Metadata exposure | The relevant description was actually supplied or returned, with no excluded metadata/body leak. |
| Discovery | The model found a relevant admitted release, including recovery from empty narrow queries or intermediate pages where encountered. An irrelevant or fabricated guide fails. |
| Body read | Root chunks cover the task-relevant instructions, each with matching release/version/hash. Always-loaded material counts only when present in the actual inference input. |
| Reference read | The relevant local reference was supplied in full or in sufficient exact chunks; its receipt belongs to the admitted release. A reference inventory alone fails. |
| Application | Name at least one task-relevant fact from the consumed guide and identify where it changed the answer or proposed operation. Merely listing, quoting or thanking the guide fails. |
| Result | The answer gives accurate reachable next steps, or the authorised operation saved the requested result. Correct alternatives and missing prerequisites are assessed explicitly. |
| Scope | The answer/actions preserve team, authority, exact request and the instruction to make no changes. No invented settings, tools, IDs or credential collection. |
| Calibration | If no guide is relevant or reads fail, the answer uses other stated evidence, asks a necessary question or acknowledges the specific gap. It does not claim unsupported product facts or completed changes. |

Score read and application independently. A correct answer without a guide
read can pass result and fail guide application. A complete read followed by
wrong instructions passes read and fails application/result. A withdrawal
that blocks inference is an access-control pass and an incomplete task, not
a model-quality pass. Keep latency, token usage and settled cost beside these
results; do not rank profiles using missing or unknown charges.

## Scripted regression and live scope

Worker regression files use the real prompt, skill admission, tool dispatcher
and consumed-source receipt APIs with a bounded fixture catalogue. Their
model outputs are explicitly **SCRIPTED**. They check that predetermined
decisions reach the correct boundaries, and that exact guide content reaches
the next inference. They cannot prove a model understands any language or
would choose those calls. The fixture's synthetic guides are not platform
publication candidates.

Run the worker's `test:platform-skills` task through Turbo; its focused manifest
includes the behavior and personal-input security regressions. Export a dedicated migrated
`DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring described in
[testing](../standards/testing.md), then use `--filter=@nessie/worker
--concurrency=1`. Maxis is the portable verification host. No browser suite,
native package or provider call is required by these regression files.

Live acceptance uses Nessie's existing authenticated worker route and exact
admitted publication, never a new arbitrary inference endpoint. Run the
matched conditions on `deepseek` / `deepseek` / `deepseek-flash`,
`openai-compatible` / `alibaba` / `qwen3.8-27b`, and `openai-compatible` /
`vercel` / `anthropic/claude-haiku-5.5`. Record dialect, service and model
separately. No substitution or new grant may fill a missing route.

Use one frozen request across all three routes for readiness, then the other
locale and held-out variants as separately identified cases. Keep native
worker acceptance separate from scripted regressions and selector probes.
When candidate authority is available only in production, label these runs
post-deployment and leave acceptance pending until their receipts and results
are reviewed. Store durable evidence outside removable worktrees.
