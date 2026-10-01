# API source checkpoint — October 1

This is the preserved `b3295c801` source checkpoint. The subsequent AUTH323
producer and UTC admission correction passed a 37/37 restricted PostgreSQL
cohort; its exact scope and remaining full-app gates are recorded in
[the implementation journal](api-implementation.md#original-voice-producer-and-utc-projection-checkpoint-2026-10-01).
The failures and draft inventory below describe that earlier checkpoint.
The later notification source checkpoint clears all nine API diagnostics and
the two file-size requirements; it is recorded in the
[implementation journal](api-implementation.md#notification-api-source-checkpoint-2026-10-01).
Native notification purposes and complete app/release gates remain required.

This is a source checkpoint, not a backend release. Canonical Team keys, live
identity presentation, original provider-use retention and the retired sign-in
mutation graph compile against the integrated source prerequisites. The full
API remains blocked by nine diagnostics in frozen recipient writers. Voice
enrollment-to-renewal has no functional positive; its three SQL migrations
remain unpublished drafts.

## Verification boundary

| Check | Actual result |
| --- | --- |
| Full API Turbo typecheck | 34 dependency tasks pass; API fails with the nine diagnostics below. |
| Focused connected source/test compiler | 35/35 Turbo tasks pass. Strict API settings are retained. The selected roots are listed below; actual Fastify cookie/multipart declarations supply the same plugin types as application composition. |
| Edited/new TypeScript lint | 127 files pass with zero warnings. |
| Final bounded native diagnostic | 29 assertions: 18 pass, 11 fail, zero cancellations or skips; 34 dependency builds pass. This is an occupied, owned diagnostic fixture, not a final fresh lexical replay. |
| Private verifier permission correction | Before/after `pg_proc` attributes and every other ACL are identical. Only non-grantable `require_team_scope()` EXECUTE for the existing NOLOGIN scope-verifier is added. |
| Final restricted database guards | All five separately authenticated catalogue checks pass; zero other fixture connections. Every test child and verifier pool is closed. |
| Source architecture review | Two touched legacy files remain over the 500-line standard: `api/src/routes/agents.ts` (1120 lines) and `api/src/services/message-create.ts` (595 lines). Their refactors remain unresolved; focused ESLint is not complete architecture fulfilment. |

The focused compiler selected the Voice enrollment/errors/device/installation/
rotation sources; message authors/read presenter; external-agent instance and
history synchronization; DeepSignal MCP call; app-connection recovery state,
actions and presenter; and their four Voice, message-directory and pure-role
test roots. Its temporary strict config/script and real plugin declarations
were restored or kept outside tracked source. It does not replace the full API
compiler or exclude a failed test from the mandatory package scripts.

The already published [five-profile bootstrap proof](api-pristine-build-proof.md)
remains a separate 27/27 committed-source checkpoint. It does not include the
unpublished Voice migrations. The complete AUTH cohort was not rerun at this
checkpoint; previous AUTH213/205 evidence remains bounded by its original
revision. No installed mobile binary, live external provider or production
deployment was verified here.

## Full API compiler blockers

These files are unchanged by this checkpoint. Replacing a stale key or local
membership join would not supply the missing authorized recipient producer.

| File | Diagnostics | Missing contract |
| --- | --- | --- |
| `api/src/routes/knowledge-shares.ts` | 1: retired `UserAlert.userId_eventKey` selector | Original recipient delivery for a share alert. |
| `api/src/services/announcement-audience.ts` | 2: local nullable display-name projection and retired `Team.project` relation | Original audience capture and recipient delivery without local SSO profile/membership authority. |
| `api/src/services/push-attention.ts` | 5: retired `ownerMembership`, resulting owner/binding projection errors, two alert selectors | Original private recipient discovery and authorized recipient transaction. |
| `api/src/services/team-invite-alerts.ts` | 1: retired alert selector | UOA-authorized invitation recipient delivery. |

No new audience producer, disabled-notification success, membership fallback,
unchecked selector substitution or compiler cast was introduced. These are
release blockers.

## Native failures retained

The exact verifier EXECUTE correction removes the earlier native42501 during
mint. Mint then writes its new credential, and bearer authorization plus strict
`own_credential` parsing reach the comparison in
`api/src/services/credential-team-admission.ts:63`. That comparison rejects the
credential with `AUTHORITY_REVOKED`; which identity/Team/version/expiry field
differs is not established. The renewal and explicit local-mode positives fail,
and HTTP refresh returns401 instead of201. The source-retirement rejection
tests cannot prove the intended race while their starting credential lacks a
successful admission positive.

The actual device-reference negatives, own/peer device metadata refusal and
overlapping six-device registration cap pass. The two structural token and ten
pure-role cases also pass. These do not deliver enrollment-to-renewal.

Independently, the message sender test fails at its standard Channel INSERT
with native23514 before it can exercise the message author presenter. Its exact
original org/Team/Project input remains in the test, with no integrity waiver.
The original-Team direct-message directory case passes. Both the first failure
and final diagnostic are retained in the protected checkpoint archive.

## Unpublished AUTH323 dependencies

None of these migration folders is committed by the source checkpoint:

| Draft | Source dependencies |
| --- | --- |
| `20260930132300_original_voice_rotation_intents` | `beginVoiceRotation` / `inspectVoiceRotation` compiled AUTH handles; `voice/original-voice-rotation.ts` captures and resolves the opaque original-bearer intent. |
| `20260930132310_original_voice_rotation_commit` | `security.consume_original_voice_rotation(uuid,text,text)` is called by that source adapter inside the independently admitted original-human transaction. |
| `20260930132320_original_voice_installation_producers` | `registerVoiceInstallation`, `readOwnVoiceInstallation`, `revokeOwnVoiceInstallation` fixed AUTH handles used by `voice/voice-installation.ts`; `voice-device-credential.ts` calls `security.lock_original_voice_provisioning_device(uuid)` before its mint. The draft also supplies the personal-device structural correction, producer/source locks and deferred credential/device commit guards. |

The source handles, Voice route adapters, Voice session re-export, additive
Team/selection DTO fields and new native fixtures are committed only as a
connected source checkpoint. Without these SQL producers they fail closed.
The new tests remain in the AUTH/package discovery path so that missing
functionality remains visible. Unproved SQL bytes are preserved as private
copies with SHA256 checksums and source patches outside the worktree. Their
protected manifest is reported with the source commit; it contains no fixture
credentials or signing keys.

Draft323 additionally requires a proved deployment decision for an existing
non-default `NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER` override, fresh ordered
SQL replay and a successful enrollment/admission/rotation/HTTP cohort. No
success or deployment claim follows from this checkpoint.

## Existing limitations

The [canonical closure contract](api-canonical-closure.md) records the safe
refusals and unchanged functional obligations. Ordinary local password re-entry
remains `PASSWORD_AUTH_DISABLED`; original320 first-owner and215 refresh are
separate tested capabilities. Unsanctioned local membership writes, organization
settings, administrator-authored local-model settings, another person's private
effective settings and the paused-private-agent count remain unavailable.
Configured-trigger recovery remains blocked until its genuine original-source
reauthorization producer exists. Existing functional tests must continue to
expose these gaps.

Frozen invite/share/announcement/attention writers, configured-source producer
families and global reconciliation are still backend cutover blockers. The two
over-limit legacy source files also remain unresolved review requirements. No new
Swift/mobile/push, recipient, configured-source or reconciliation lane was
opened to bypass them. Work stops at this checkpoint.
