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

These are all current `type="checkbox"` hits under `admin/src` (excluding canonical Checkbox implementation). The raw control is not automatically wrong; migrate the first four only if shared styling/semantics match after visual review. Keep specialized table/composer controls when they are integrated into custom selection logic.

| Current location | Actual purpose | Status |
|---|---|---|
| `pages/channels/ThreadInboxCard.tsx:263-271` | “also send to channel” optional reply broadcast | Consolidated with ThreadReplyPanel in `components/features/channels/AlsoSendToChannel.tsx`; same checked state callback, label, accent and disabled gates. |
| `pages/comms/CommsCrmSettingsPage.tsx:300-302` | Confirm dedicated integration scope before configuration | Keep checkbox: explicit acknowledgement/confirmation, not a persistent setting. |
| `pages/project/settings/LinearBoardSetupSection.tsx:98` | Select project scope in a setup flow | Candidate Checkbox; verify label and disabled behavior. |
| `components/features/workflow-tools/ToolsTable.tsx:41` | Table row selection | Keep: table selection control and bulk-selection contract. |
| `components/features/projects/kanban/TaskChecklistStep.tsx:43` | Mark checklist step complete | Keep: task completion control. |
| `components/features/hubspot-sync/SyncConnection.tsx:133` | Select sync/configuration option | Candidate; inspect before altering. |
| `components/features/channels/workspace/ChannelConversationSurface.tsx:428` | Require confirmation before public admin-only posting | Keep: different authorization confirmation, not reply broadcast. |
| `components/features/channels/AgentCardBlocks.tsx:407` | Toggle/choose agent card block option | Candidate only if ordinary multi-choice; preserve if editor protocol requires native input. |
| `components/features/channels/thread-panel/ThreadReplyPanel.tsx:366-372` | “also send to channel” optional reply broadcast | Consolidated with ThreadInboxCard in `components/features/channels/AlsoSendToChannel.tsx`; retains its flex-shrink styling. |
| `components/features/comms/contacts/MergeReviewDialog.tsx:169` | Choose contacts in merge review | Candidate Checkbox, multi-select semantics. |
| `components/features/platform-skills/SkillImportDialog.tsx:51` | Include skill during import | Candidate Checkbox. |
| `components/features/comms/CommsSenderReader.tsx:116` | Table/list row selection | Keep: custom bulk selection. |
| `components/features/agent-store/publish/PublishTravelGroup.tsx:68,109,142` | Publishing group choices | Candidate Checkbox; verify native `FormData` integration before replacement. |

No current raw checkbox appears in `NotificationPreferencesForm.tsx`; lines 233/245 are time inputs. Historical comments in `Checkbox.tsx` mention earlier raw-control issues but are not evidence that those consumers still exist. Current consumers use shared `Switch`/`Checkbox` in the notification page.

## Repeated behavior evidence and proposal

- **Pending button state is currently composed per feature, not one missing primitive.** `SiteAgentSignInPage.tsx:28-48,70` uses local `busy` and an error boolean while issuing a cross-window session; its button is disabled on invalid/busy/context state. This is a protocol action, so retain local error recovery and avoid generalized submit abstraction.
- **Bootstrap is an onboarding form with a distinct whole-form error.** `BootstrapPage.tsx:42-46,77-89,201-202` uses `isSubmitting`, clears then sets a page error on failure, and changes submit copy while pending. This aligns with `FormError` semantics if markup is inline, but is not equivalent to Site Agent's retry/protocol UI.
- **Telephone verification has field and mutation feedback.** `TelephoneProfileSection.tsx:100-147` validates a six-digit code locally, shows a field error, disables confirm while busy, and separately renders mutation failure in a `Notice role=alert`. These are correctly distinct states; no common abstraction is warranted from these three examples.
- **Existing feedback primitives already cover the reusable layer.** `FormActions.tsx` defines footer placement plus `FormError` (role alert) and `FormSuccess` (role status); `FormFieldError.tsx` owns field-error wiring. Proposal: leave the three named forms intact. Audit further only for a specific form that fails to surface rejection or repeats literal field/error association; migrate those exact cases to existing primitives, without introducing a pending-button abstraction.

## Priority and implementation status

1. **Done, source review:** the two matching reply-broadcast options now share `AlsoSendToChannel`; the ChannelConversationSurface checkbox is correctly classified as posting confirmation and excluded. Browser behavior and screenshot verification remain pending.
2. **P3, verify before edit:** inspect buttons/fields in a representative multi-step form for missing disabled/error association; use existing primitives where missing. Current evidence from the named examples supports keeping their distinct behavior.
3. **P3, no action:** semantic badge families and specialized domain controls have clear, separate jobs; no concrete duplicated implementation was established in this pass.

## Screenshot scope if a later change is approved

For the reply-broadcast consolidation, the affected placements are Threads → Thread Inbox reply composer and channel thread-panel reply composer. The ChannelConversationSurface confirmation is not affected. Before/after coverage must match screens, states, theme and viewport at desktop 1280 and mobile 390; include disabled/selected/error states when reachable. No UI change or screenshot is claimed by this audit.
