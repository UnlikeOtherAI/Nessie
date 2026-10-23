# Controls audit

Audit base: `c004348f7c26cf22320839e6be87bbb18ed1874b`. Scope: buttons/actions, form controls, labels/badges, and validation/feedback. This inventory and proposal do not change rendered UI.

## Existing shared contracts

- **Buttons:** `.admin-button` and variants (`primary`, `secondary`, `danger`, `compact`) in `admin/src/styles.css` are the visual base. A literal `<button>` is not inherently drift when it uses this contract. Specialized actions remain domain components: `RunStopButton`, `FocusModeButton`, `AttachmentFileButton`, and `EmojiReactionButton`.
- **Text controls:** `Input`, `Select`, and `Textarea` in `admin/src/components/shared/FormControls.tsx` apply `.admin-input`, compact sizing, mono styling, and `FormField` accessibility wiring. Domain controls such as `CodeInput`, `TokenInput`, `MentionInput`, `ColourField`, `EmojiField`, and `CopyField` retain specialized behavior.
- **Fields/errors:** `FormField`, `FieldLabel`, and `FormFieldError` are the form composition and accessibility primitives. Field errors remain distinct from operation-level feedback.
- **Booleans:** `Checkbox` supports default/row/touch targets; `Switch` owns binary on/off; `SwitchRow` composes label and description. Checkbox means multi-choice, Switch means a setting toggle.
- **Badges/labels:** `PresenceBadge`, `UnreadBadge`, `LabelPill`, `SectionLabel`, and domain badges (`ToolBadge`, `AppTrustBadge`, `AppIconBadge`) distinguish semantic jobs. Preserve domain-specific meaning.

## Evidence of drift to address

1. **Raw checkbox styling and semantics.** `admin/src/pages/channels/ThreadInboxCard.tsx:263` has an inline checkbox. `Checkbox.tsx` documents browser-blue raw controls in `ExecutorCreatePanel` and `ExecutorDesktopCompanionPanel`. `admin/src/pages/settings/notifications/NotificationPreferencesForm.tsx:233,245` has raw checkbox inputs and a native select at 257. Review these consumers; migrate only controls that are genuinely boolean settings or multi-select.
2. **Boolean controls vary by context.** `Checkbox.tsx` documents an agent designer mismatch where checkbox and switch represented the same boolean, and four settings using raw checkbox beside Switch. Classify each as setting toggle or multi-select, then align its shared control.
3. **Submit feedback is locally composed.** `FormActions.tsx` centralizes action layout, while forms own pending/disabled/error/success behavior. Compare `SiteAgentSignInPage.tsx:70`, `BootstrapPage.tsx:201`, and `TelephoneProfileSection.tsx:110,147`; consolidate only repeated behavior. Success toast and field error are distinct.
4. **Native controls are not automatically defects.** Search, password, color, file, code-entry, and rich composer inputs can require native behavior. Retain specialized controls when wrappers would remove attributes, keyboard behavior, or accessible semantics; otherwise use shared control and FormField context.

## Proposed implementation sequence

1. Inventory raw checkboxes and boolean settings; classify and consolidate repeated boolean markup to `Checkbox`/`Switch`/`SwitchRow` without changing copy or layout.
2. Audit field error wiring and submit pending/error feedback across form families; consolidate identical contracts into existing `FormField`/`FormFieldError`/`FormActions` without inventing an abstraction absent repetition.
3. Normalize badge/label use only where the same semantic status has duplicated presentation. Keep presence, unread, trust, tool, and app icon badges separate.

## Screens and screenshot coverage if implementation changes UI

Potentially affected screens: Thread Inbox (selection checkbox), Settings → Notifications, executor create/desktop companion panels, and forms selected during feedback review. For each changed screen, capture matching baseline and final desktop (1280px) and mobile (390px) screenshots, including default, disabled/pending, invalid/error, and success states where exposed. Embed all in the PR description. No UI changes are made in this audit.
