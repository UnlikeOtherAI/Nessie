# Question and secret acceptance refinements

Status: required work, 7 November 2026. G02's source findings and G19's
acceptance audit refine P15–P17/P36/P37; they do not establish delivery.
Original T3 source is `25bf84ab07f53f141c20239c63e383823a9d5ea0`.
Existing Nessie/executor observations were inspected at private `f1f98f2`
and public `04c853a`. The later `aa778cee` HTTP/auth proof does not cover
successful session synchronization.

## Required boundaries

| Current source or fixture | Required outcome and owner |
| --- | --- |
| Dedicated secret helper/schema trims values, unlike pasted-secret input. | P17/T13 source privacy owner preserves exact values, including whitespace and line endings. Declare codec/helper changes as hash-bound compatibility patches and test actual source. |
| Claude dynamic tool events can contain original `request_secret` input before storage (`ClaudeAdapterV2.ts:6175`, `:10305`). | P17/T11/T13 redact registered sensitive fields before tool events/output persist, while retaining ephemeral input for the authorized operation. Use explicit tool/schema identity, never prose heuristics. Audit both adapters and public/error projections. |
| Original `SecretResolver` retains plaintext in a lifetime Map after consumption. | P17/T13's required use port must not introduce that cache. Original local-vault implementation stays excluded. Bind use to current owner/team/computer/request/provider session. |
| Original reference consumption checks project binding; cleanup removes stored delivery values. | P17/P36/T13 rechecks exact target and fresh vault-use authority. Possession alone grants nothing. Cleanup erases transport material, never the saved vault record. |
| Existing host-file answer fixtures accept `secret_saved` without a canonical vault save. | P17/T13/T18/T20 retain these as transport tests only. A saved result requires canonical persistence, including masked question fields and cardless/pasted requests. |
| Existing unknown-outcome/expiry fixtures allow a replacement; the legacy action fingerprint omits `answer.secret`. | P15–P17/P37/T07/T13 reconcile the original operation. Same actor/ID/value replays; different value conflicts through a scoped canonical reference or confidential keyed fingerprint. Transport expiry cannot erase saved state or prove non-consumption. |
| Vault writes precede metadata, mint random references and can encounter failed compensation. | P17/P37/T13 adds durable save claims/reconciliation over canonical storage. Lost external-write response, committed metadata with lost acknowledgement, failed audit/compensation and competing devices converge on one result. Never blindly delete a possibly committed value. |

Canonical storage and authority dependencies are in
[the protocol](protocol.md#requests-files-workspace-and-terminal-boundaries).
`Secret`/`SecretGrant` remain metadata-only. C04 repairs authority and historical
grants; T01 owns the additive subject migration. Existing UUID scope/principal
IDs and vault namespace paths stay unchanged. Bound authorization requires both
the UUID and pinned subject plus fresh UOA admission; unresolved/padded historical
subjects deny rather than normalize or merge. Non-NULL blank organisation
bindings fail closed. Product project access cannot replace UOA team admission.

## Durable acceptance

T13 covers vault unavailable; external write committed but response lost;
metadata committed but acknowledgement lost; failed compensation; saved with
provider delivery failed/unknown; competing save/decline and same-name conflicts;
timeout, cancellation and revocation; exact bytes; and persistence through
transport cleanup. Synthetic canaries stay absent from ordinary question history,
tool events, drafts/outbox, caches, logs, receipts and notifications. Save identity
and original field/answer ordinals survive retries.

P16/T13/T18 preserve option values separately from translated/duplicate labels,
initial/cleared/optional/multiple answers, attachment-only answers and stale-draft
pruning. Include English, Czech, slang and misspelled inputs, whitespace-sensitive
answers and unusual structured IDs such as `__proto__`. Assert IDs, bytes and
outcomes; semantic intent remains model-judged.

T09/T19/T20 must run a successful original-client readiness/snapshot/history/
stream recovery journey with real engine-produced codec-valid responses and
shared client stores. URL construction and synthetic 401 fixtures do not prove
it. Cross-boundary loss tests retain the same command/message/request IDs through
client, broker, engine, provider and both viewers. Acceptance, delivery and
consumption remain distinct outcomes.

Windows delivery requires real owner-only DACL inspection before synthetic bytes
are written, refused non-owner access and cleanup on the final admitted artifact.
A mocked security helper is not installed ACL evidence. Browser/device/provider
journeys remain separately labelled and within changed scope; no unrelated
native build or CI browser suite follows from this matrix.
