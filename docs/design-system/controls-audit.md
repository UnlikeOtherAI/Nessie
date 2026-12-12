# Controls audit

Audit base: `c004348f7c26cf22320839e6be87bbb18ed1874b`. Read-only inventory for actions, fields, booleans, labels/status badges and feedback. UI appearance is not changed by this audit.

## Current shared catalog

| Family | Canonical API | Current use and intentional variants |
|---|---|---|
| Button/action | `.admin-button` plus `admin-button-primary`, `-secondary`, `-danger`, `-compact` (`admin/src/styles.css`); `FormActions` for form footer; `RunStopButton`, `FocusModeButton`, `AttachmentFileButton`, `EmojiReactionButton` for specialized jobs | Page and feature actions across `admin/src/pages` and `components/features`. Link-like navigation remains links; icon-only/row actions can use their own hit-area contract. |
| Text fields | `Input`, `Select`, `Textarea` (`components/shared/FormControls.tsx`), `FormField` (`shared/FormField.tsx`) | Default/compact, mono, native attributes/ref; FormField supplies id, required, help, error and accessible description. Specialized `CodeInput`, `TokenInput`, `MentionInput`, `ColourField`, `EmojiField`, `CopyField` keep domain interaction. |
| Boolean/multi-choice | `Checkbox` (`primitives/Checkbox.tsx`: default/row/touch); `Switch` (`primitives/Switch.tsx`); `SwitchRow` (`shared/SwitchRow.tsx`) | Checkbox for selecting multiple independent choices; Switch for persistent single setting. Row/touch affect target and layout. |
| Feedback | `FormFieldError`/`fieldErrorAria`/`renderFieldError` for field validation; `FormActions` exports `FormError` and `FormSuccess`; `Notice` for general notices | Field invalid state associates via id/aria-describedby. Whole-operation failures use alert; success uses status. Loading is represented by pending/disabled and caller copy where applicable. |
| Labels/status | `FieldLabel`, `SectionLabel`; `PresenceBadge`, `UnreadBadge`, `LabelPill`; feature badges `ToolBadge`, `AppTrustBadge`, `AppIconBadge` | Distinct semantic classes; do not merge presence, unread count, trust state, tool type or app icon into a generic badge. |

## Verified raw checkbox inventory

The table records every native checkbox consumer under `admin/src` at the audit base. The two reply consumers now delegate their native input to `AlsoSendToChannel`. Native inputs are explicit retained exceptions below; there is no unapproved migration implied by this inventory.

| Current location | Actual purpose | Status |
|---|---|---|
| `pages/channels/ThreadInboxCard.tsx:263-271` | “also send to channel” optional reply broadcast | Consolidated with ThreadReplyPanel in `components/features/channels/AlsoSendToChannel.tsx`; same checked state callback, label, accent and disabled gates. |
| `pages/comms/CommsCrmSettingsPage.tsx:300-302` | Confirm dedicated integration scope before configuration | Keep checkbox: explicit acknowledgement/confirmation, not a persistent setting. |
| `pages/project/settings/LinearBoardSetupSection.tsx:98` | Select project scope in a setup flow | Retained: project import routing selection, shown only for active routes in selected-project mode; destination pending state disables it. The 44 px label also names the dependent destination fields. |
| `components/features/workflow-tools/ToolsTable.tsx:41` | Table row selection | Keep: table selection control and bulk-selection contract. |
| `components/features/projects/kanban/TaskChecklistStep.tsx:43` | Mark checklist step complete | Keep: task completion control. |
| `components/features/hubspot-sync/SyncConnection.tsx:133` | Confirm dedicated HubSpot credential scope | Retained: setup acknowledgement, disabled while the configuration command is pending; same semantic role as the CRM integration acknowledgement. |
| `components/features/channels/workspace/ChannelConversationSurface.tsx:428` | Require confirmation before public admin-only posting | Keep: different authorization confirmation, not reply broadcast. |
| `components/features/channels/AgentCardBlocks.tsx:407` | Edit a schema-defined boolean agent-card answer | Retained: the card renderer applies shared field id/ARIA/required/disabled properties and writes the block key as a boolean. It is a domain form renderer, not a persistent setting. |
| `components/features/channels/thread-panel/ThreadReplyPanel.tsx:366-372` | “also send to channel” optional reply broadcast | Consolidated with ThreadInboxCard in `components/features/channels/AlsoSendToChannel.tsx`; retains its flex-shrink styling. |
| `components/features/comms/contacts/MergeReviewDialog.tsx:169` | Explicitly merge conflicting HubSpot/DeepCRM records | Retained: destructive merge confirmation after selecting the surviving CRM record. Contact and record selection use separate choice controls; this checkbox does not select contacts. |
| `components/features/platform-skills/SkillImportDialog.tsx:51` | Include skill during import | Retained: catalogue row selection updates selected skill slugs and gates Import drafts when none are selected; the row label is a 44 px target. |
| `components/features/comms/CommsSenderReader.tsx:116` | Table/list row selection | Keep: custom bulk selection. |
| `components/features/agent-store/publish/PublishTravelGroup.tsx:68,109,142` | Publishing group and item selection | Retained: select-all has an imperative indeterminate state; refused rows disable selection, and the instructions group is always checked/read-only/disabled. State uses callbacks and Sets, not FormData. |

No current raw checkbox appears in `NotificationPreferencesForm.tsx`; lines 233/245 are time inputs. Historical comments in `Checkbox.tsx` mention earlier raw-control issues but are not evidence that those consumers still exist. Current consumers use shared `Switch`/`Checkbox` in the notification page.

## Native radio exceptions

`ChoiceGroup` is the canonical ordinary single-choice group. The remaining native radio sites below are retained in this change; this is a source inventory, not a claim that their visual states have been compared. No repeated interaction implementation is removed without consumer coverage.

| Source under `admin/src` | Current role and retained contract |
|---|---|
| `pages/comms/CommsCrmSettingsPage.tsx` | Provider choice with a description and command-disabled state; grouped by `crm-provider`. |
| `pages/settings/connections/AddSendAuthorization.tsx` | Judged versus always send authority; each choice explains its boundary and judged mode reveals the boundary editor. |
| `pages/project/settings/SourceMappingPanel.tsx` | One default external state per mapped category; unavailable for unmapped/archived categories and while saving. |
| `pages/project/settings/TypesSettingsSection.tsx` | New task type role, standard or epic, inside a labelled fieldset. |
| `components/features/comms/contacts/MergeReviewParts.tsx` | Survivor contact and conflicting CRM record selection, in distinct named groups and rich record cards. |
| `components/features/comms/newsletter/StartingPoints.tsx` | Hidden radio retains native selection behind a template thumbnail card; saved-template Delete is a separate sibling action. |
| `components/features/comms/newsletter/public/UnsubscribePage.tsx` | Public unauthenticated unsubscribe scope/reason choices with explanatory cards; separate from the admin shell. |
| `components/features/agents/setup/CapabilityChoice.tsx` | Hidden radio selects a model tier card with cost meter, suggestion and provider/model metadata. |
| `components/features/billing/UoaBillingCancellationDialog.tsx` | UOA-issued cancellation choices displayed as explanatory cards; selection submits the provider's choice id. |
| `components/features/executors/ExecutorRunLauncherDialog.tsx` | Select one short-lived eligible computer candidate by opaque handle; availability and launch lifecycle remain feature-owned. |

## Repeated behavior evidence and proposal

- **Pending button state is currently composed per feature, not one missing primitive.** `SiteAgentSignInPage.tsx:28-48,70` uses local `busy` and an error boolean while issuing a cross-window session; its button is disabled on invalid/busy/context state. This is a protocol action, so retain local error recovery and avoid generalized submit abstraction.
- **Bootstrap is an onboarding form with a distinct whole-form error.** `BootstrapPage.tsx:42-46,77-89,201-202` uses `isSubmitting`, clears then sets a page error on failure, and changes submit copy while pending. This aligns with `FormError` semantics if markup is inline, but is not equivalent to Site Agent's retry/protocol UI.
- **Telephone verification has field and mutation feedback.** `TelephoneProfileSection.tsx:100-147` validates a six-digit code locally, shows a field error, disables confirm while busy, and separately renders mutation failure in a `Notice role=alert`. These are correctly distinct states; no common abstraction is warranted from these three examples.
- **Existing feedback primitives already cover the reusable layer.** `FormActions.tsx` defines footer placement plus `FormError` (role alert) and `FormSuccess` (role status); `FormFieldError.tsx` owns field-error wiring. Proposal: leave the three named forms intact. Audit further only for a specific form that fails to surface rejection or repeats literal field/error association; migrate those exact cases to existing primitives, without introducing a pending-button abstraction.

## Priority and implementation status

1. **Consolidated, source review:** the two matching reply-broadcast options now share `AlsoSendToChannel`; the ChannelConversationSurface checkbox is correctly classified as posting confirmation and excluded. The real-consumer headless fixture passed on Maxis for both placements at 1280 and 390 px, including send routing, disabled gates and retry. Matching captures cover all five states.
2. **Inspected, retained:** the named pending/error examples keep their distinct protocol and field behavior. This pass found no missing error association that warrants a product edit in those examples.
3. **P3, no action:** semantic badge families and specialized domain controls have clear, separate jobs; no concrete duplicated implementation was established in this pass.

## Reply-broadcast screenshot scope

For the reply-broadcast consolidation, the affected placements are Threads → Thread Inbox reply composer and channel thread-panel reply composer. The ChannelConversationSurface confirmation is not affected. Before/after coverage must match screens, states, theme and viewport at desktop 1280 and mobile 390; include disabled/selected/error states when reachable. The paired fixture captures cover both actual consumers, rather than an isolated copy of the label.

## Durable reply consumer verification

`admin/e2e/reply-broadcast` renders the actual `ThreadInboxCard` and `ThreadReplyPanel`, their feeds, composers and draft hooks with controlled API responses. The headless runner captures unchecked, checked, pending, unresolved-response and completed-send states at 1280 and 390 px. It asserts keyboard toggling, true/false broadcast send extras, reply-root routing, disabled choices during pending/unknown results, and idempotent retry. Set `REPLY_BROADCAST_EVIDENCE_DIR` outside the checkout and `REPLY_BROADCAST_PHASE=before` for baseline captures; run the identical fixture against the base product files and final product files. This fixture does not establish live server delivery.

## Delivery ledger

| Result | Scope | Evidence and remaining limit |
|---|---|---|
| Consolidated | Two matching reply-broadcast labels → `AlsoSendToChannel` | Source preserves each translation namespace and disabled expression; panel retains flex-shrink. The real-consumer browser fixture owns runtime/screenshot proof. |
| Inspected and intentionally retained | Eleven other native-checkbox consumer sites, including three distinct PublishTravelGroup inputs | Every row above has an explicit purpose and decision. There are no open checkbox migration candidates in this report. This does not claim every retained control has matching visual geometry. |
| Inspected and intentionally retained | Ten native-radio source sites outside canonical ChoiceGroup | Rich cards, destructive/authority choices and category-specific grouped selection remain feature-owned; exact contracts are listed above. |
| Existing reuse | Buttons, fields, validation, notices and semantic badge families | Shared CSS/component composition is already reuse. Three named pending/error flows were inspected; no new generic abstraction is justified. |
| Outside this controls pass | Every visual state of every retained feature-specific control | Catalog presence is source evidence, not a browser pass or a claim that all historical inconsistencies have been repaired. A later concrete inconsistency needs its own matching consumer verification. |

The recorded consumer verification and reproducible command are in [reply broadcast verification](../testing/reply-broadcast.md).

## Model chooser label association

The account-doorway journey exposed two simultaneous `agent-model` IDs: the capability-card fieldset and its expanded More options input. A model label could therefore resolve to the non-labelable fieldset instead of its input. The capability group keeps the Design Assistant's stable `agent-model` reveal anchor. Only the coexisting custom chooser now uses `agent-custom-model` for its label, input, listbox and error references. Direct and model-only input anchors remain unchanged. This changes association rather than appearance or selection behavior; matching final account-journey captures and DOM assertions verify the affected new-agent and existing-agent More placements. Error references are checked when present; the journey does not induce an API error.
