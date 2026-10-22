# Comms form validation screenshots

These paired screenshots show browser submit attempts on CRM definition forms
and contact imports. Images in `before/` use the product source at
`30f9d27e89b949fe764d704d8d862c7fa7925120`; only the capture harness was
adapted to record the same state. Images in `after/` use this branch.

## CRM definitions

At desktop (1280) and phone (390), HubSpot and DeepCRM show an empty field
definition and a field with no options. DeepCRM also requires a reference
target. Each image is named for its provider, viewport and validation state.

| Before | After |
| --- | --- |
| ![Before, HubSpot field definition required, desktop 1280](screenshots/before/hubspot-1280-field-definition-validation.png) | ![After, HubSpot field definition required, desktop 1280](screenshots/after/hubspot-1280-field-definition-validation.png) |
| ![Before, HubSpot field options required, phone 390](screenshots/before/hubspot-390-field-options-required.png) | ![After, HubSpot field options required, phone 390](screenshots/after/hubspot-390-field-options-required.png) |
| ![Before, DeepCRM reference target required, desktop 1280](screenshots/before/deepcrm-1280-field-reference-required.png) | ![After, DeepCRM reference target required, desktop 1280](screenshots/after/deepcrm-1280-field-reference-required.png) |
| ![Before, DeepCRM reference target required, phone 390](screenshots/before/deepcrm-390-field-reference-required.png) | ![After, DeepCRM reference target required, phone 390](screenshots/after/deepcrm-390-field-reference-required.png) |

The remaining provider/viewport combinations are included in the same folders:
HubSpot and DeepCRM field-definition and empty-options states, plus DeepCRM
reference-target states at both viewport widths.

DeepCRM record type creation is also covered with all required fields empty.
The structured-properties editor is shown twice: an invalid property key with a
valid label, and a valid key with the required label empty. Both invalid JSON
submits are asserted not to reach the fixture. HubSpot does not offer the JSON
field type, so nested JSON key/label states apply to DeepCRM only.

| Before | After |
| --- | --- |
| ![Before, empty DeepCRM record type, desktop 1280](screenshots/before/crm-definitions/deepcrm-1280-object-definition-required.png) | ![After, DeepCRM record type with inline required errors, desktop 1280](screenshots/after/crm-definitions/deepcrm-1280-object-definition-required.png) |
| ![Before, empty DeepCRM record type, phone 390](screenshots/before/crm-definitions/deepcrm-390-object-definition-required.png) | ![After, DeepCRM record type with inline required errors, phone 390](screenshots/after/crm-definitions/deepcrm-390-object-definition-required.png) |
| ![Before, invalid JSON property key, desktop 1280](screenshots/before/crm-definitions/deepcrm-1280-json-property-key-invalid.png) | ![After, JSON property key with inline error, desktop 1280](screenshots/after/crm-definitions/deepcrm-1280-json-property-key-invalid.png) |
| ![Before, invalid JSON property key, phone 390](screenshots/before/crm-definitions/deepcrm-390-json-property-key-invalid.png) | ![After, JSON property key with inline error, phone 390](screenshots/after/crm-definitions/deepcrm-390-json-property-key-invalid.png) |
| ![Before, missing JSON property label, desktop 1280](screenshots/before/crm-definitions/deepcrm-1280-json-property-label-required.png) | ![After, missing JSON property label with inline error, desktop 1280](screenshots/after/crm-definitions/deepcrm-1280-json-property-label-required.png) |
| ![Before, missing JSON property label, phone 390](screenshots/before/crm-definitions/deepcrm-390-json-property-label-required.png) | ![After, missing JSON property label with inline error, phone 390](screenshots/after/crm-definitions/deepcrm-390-json-property-label-required.png) |

## CRM affiliation end date

For both CRM providers, the runner sets an affiliation start date and submits
an end date before it. The base form is browser-invalid because the end-date
control has a `min`; the final form reports the date error inline.

| Before | After |
| --- | --- |
| ![Before, HubSpot end date before start, desktop 1280](screenshots/before/hubspot-1280-affiliation-end-before-start.png) | ![After, HubSpot end date before start, desktop 1280](screenshots/after/hubspot-1280-affiliation-end-before-start.png) |
| ![Before, HubSpot end date before start, phone 390](screenshots/before/hubspot-390-affiliation-end-before-start.png) | ![After, HubSpot end date before start, phone 390](screenshots/after/hubspot-390-affiliation-end-before-start.png) |
| ![Before, DeepCRM end date before start, desktop 1280](screenshots/before/deepcrm-1280-affiliation-end-before-start.png) | ![After, DeepCRM end date before start, desktop 1280](screenshots/after/deepcrm-1280-affiliation-end-before-start.png) |
| ![Before, DeepCRM end date before start, phone 390](screenshots/before/deepcrm-390-affiliation-end-before-start.png) | ![After, DeepCRM end date before start, phone 390](screenshots/after/deepcrm-390-affiliation-end-before-start.png) |

## Contact import

The workbook header is submitted empty and with an out-of-range column at both
viewports. Creating a new list with an empty name is reachable from desktop;
the mobile web tab bar does not expose the list creation menu, so there is no
mobile screenshot for that state.

| Before | After |
| --- | --- |
| ![Before, import header required, desktop 1280](screenshots/before/add-contacts-sheet-header-required-1280.png) | ![After, import header required, desktop 1280](screenshots/after/add-contacts-sheet-header-required-1280.png) |
| ![Before, import header out of range, phone 390](screenshots/before/add-contacts-sheet-header-out-of-range-390.png) | ![After, import header out of range, phone 390](screenshots/after/add-contacts-sheet-header-out-of-range-390.png) |
| ![Before, new contact list name required, desktop 1280](screenshots/before/add-contacts-new-list-empty-submit-1280.png) | ![After, new contact list name required, desktop 1280](screenshots/after/add-contacts-new-list-empty-submit-1280.png) |

The corresponding desktop out-of-range and phone required screenshots are also
in the paired folders.

## First SMS and email

Opening a new text or email and submitting its empty form is covered at desktop
(1280) and phone (390). On 30f9 the empty Send button was disabled; after the
change it accepts the attempt and displays the required message under each
field. The focused runner then verifies that valid sends and draft recovery
still work.

| Before | After |
| --- | --- |
| ![Before, empty SMS form, phone 390](screenshots/before/first-text-empty-validation-390.png) | ![After, empty SMS form with inline errors, phone 390](screenshots/after/first-text-empty-validation-390.png) |
| ![Before, empty email form, desktop 1280](screenshots/before/first-email-empty-validation-1280.png) | ![After, empty email form with inline errors, desktop 1280](screenshots/after/first-email-empty-validation-1280.png) |

The paired folders also include SMS and email states at the other viewport
widths.

## Connected mail compose

The mailbox and Gmail composers are opened empty and submitted at both widths.
The 30f9 base already used custom submit-time recipient validation without a
native `required` control; this change adds `noValidate` explicitly and keeps
the same visible inline error.

| Before | After |
| --- | --- |
| ![Before, Gmail empty recipient, desktop 1280](screenshots/before/desktop-gmail-empty-recipient-validation.png) | ![After, Gmail empty recipient, desktop 1280](screenshots/after/desktop-gmail-empty-recipient-validation.png) |
| ![Before, Gmail empty recipient, phone 390](screenshots/before/phone-gmail-empty-recipient-validation.png) | ![After, Gmail empty recipient, phone 390](screenshots/after/phone-gmail-empty-recipient-validation.png) |
| ![Before, mailbox empty recipient, desktop 1280](screenshots/before/desktop-mailbox-empty-recipient-validation.png) | ![After, mailbox empty recipient, desktop 1280](screenshots/after/desktop-mailbox-empty-recipient-validation.png) |
| ![Before, mailbox empty recipient, phone 390](screenshots/before/phone-mailbox-empty-recipient-validation.png) | ![After, mailbox empty recipient, phone 390](screenshots/after/phone-mailbox-empty-recipient-validation.png) |

## SMS application choice

The short answer choice in SMS requirements now carries a field-level error on
its group. The screenshots above do not yet include this application state;
the current seeded SMS application fixture has no German `Business Entity Type`
choice. The shared `ChoiceGroup` render test checks the invalid/described-by
and alert relationship.

## Team SMS prepaid credits

The reserve form is shown empty and with zero additional credits on desktop
and phone. On 30f9, both inputs leave the reserve button disabled; after the
change, submit attempts show a small inline required or positive-number error.
The focused journey also verifies successful reservation, reload recovery,
idempotent retry and the insufficient-credit response.

| Before | After |
| --- | --- |
| ![Before, prepaid amount empty, desktop 1280](screenshots/before/team-prepaid-empty-validation-1280.png) | ![After, prepaid amount empty, desktop 1280](screenshots/after/team-prepaid-empty-validation-1280.png) |
| ![Before, prepaid amount zero, phone 390](screenshots/before/team-prepaid-zero-validation-390.png) | ![After, prepaid amount zero, phone 390](screenshots/after/team-prepaid-zero-validation-390.png) |

The paired folders also include both validation states at the other viewport.

## SMS short-choice and business address fields

A focused synthetic fixture renders the actual `RequirementField` with a
short select choice. On submit, both revisions block a write; final marks the
choice group invalid and links it to the small inline message. The 30f9 state
shows the older boxed error.

| Before | After |
| --- | --- |
| ![Before, SMS short choice required, desktop 1280](screenshots/before/requirement-short-choice-1280.png) | ![After, SMS short choice required, desktop 1280](screenshots/after/requirement-short-choice-1280.png) |
| ![Before, SMS short choice required, phone 390](screenshots/before/requirement-short-choice-390.png) | ![After, SMS short choice required, phone 390](screenshots/after/requirement-short-choice-390.png) |

The same fixture renders the actual `BusinessAddress` component with an empty
new address. On 30f9 Save remains disabled and the legal Replace route cannot
reach this form, so the baseline pair records that empty state without a
submit. Final allows the click and shows inline errors; the fixture confirms
no address request was made.

| Before | After |
| --- | --- |
| ![Before, empty business address form, desktop 1280](screenshots/before/business-address-empty-1280.png) | ![After, business address field errors, desktop 1280](screenshots/after/business-address-empty-1280.png) |
| ![Before, empty business address form, phone 390](screenshots/before/business-address-empty-390.png) | ![After, business address field errors, phone 390](screenshots/after/business-address-empty-390.png) |

## Channel activation

The synthetic mailbox is added, synced, assigned a reader, and its empty
activation form is submitted. The base form is browser-invalid because the
date and handover fields are `required`; final renders two inline required
messages. The captured journey continues with valid handover data and reaches
the activated state.

| Before | After |
| --- | --- |
| ![Before, empty channel activation, desktop 1280](screenshots/before/desktop-empty-validation.png) | ![After, channel activation errors, desktop 1280](screenshots/after/desktop-empty-validation.png) |
| ![Before, empty channel activation, phone 390](screenshots/before/phone-empty-validation.png) | ![After, channel activation errors, phone 390](screenshots/after/phone-empty-validation.png) |
| ![Before, valid handover details, desktop 1280](screenshots/before/desktop-handover-evidence.png) | ![After, valid handover details, desktop 1280](screenshots/after/desktop-handover-evidence.png) |
| ![Before, channel activated, desktop 1280](screenshots/before/desktop-activated.png) | ![After, channel activated, desktop 1280](screenshots/after/desktop-activated.png) |

## Channel decision outcomes

The shared channel decision editor rejects duplicate outcome IDs. The base
shows its red alert above the outcomes; the final version places the same
message directly under the invalid outcome name and links the error to the
options group. Each viewport is captured after re-entering the same invalid
state because switching between desktop and phone remounts the editor.

| Before | After |
| --- | --- |
| ![Before, duplicate decision outcome, desktop 1280](screenshots/before/desktop-duplicate-outcome-id.png) | ![After, duplicate outcome error beneath field, desktop 1280](screenshots/after/desktop-duplicate-outcome-id.png) |
| ![Before, duplicate decision outcome, phone 390](screenshots/before/phone-duplicate-outcome-id.png) | ![After, duplicate outcome error beneath field, phone 390](screenshots/after/phone-duplicate-outcome-id.png) |

## Feedback composer

The empty feedback dialog is reached from the index fixture at desktop and
phone widths. The 30f9 submit control is disabled; after it accepts the
attempt, both required fields show their inline messages.

| Before | After |
| --- | --- |
| ![Before, feedback composer empty, desktop 1280](screenshots/before/feedback-required-validation-1280.png) | ![After, feedback required errors, desktop 1280](screenshots/after/feedback-required-validation-1280.png) |
| ![Before, feedback composer empty, phone 390](screenshots/before/feedback-required-validation-390.png) | ![After, feedback required errors, phone 390](screenshots/after/feedback-required-validation-390.png) |

## Capture commands

```sh
CRM_FIELD_VALIDATION_ONLY=1 FORM_VALIDATION_EXPECT_INLINE=0 \
  CRM_RECORD_SHOTS_DIR="$HOME/.nessie/testing/comms-form-validation/before/crm-records" \
  pnpm --filter @nessie/admin test:e2e:crm-records

CRM_DEFINITION_SHOTS_DIR="$PWD/docs/testing/form-validation-comms/screenshots/after/crm-definitions" \
  pnpm --filter @nessie/admin test:e2e:crm-definition-validation

# 30f9d27e89 baseline: copy the committed runner into that checkout first.
FORM_VALIDATION_EXPECT_INLINE=0 \
  CRM_DEFINITION_SHOTS_DIR="$PWD/docs/testing/form-validation-comms/screenshots/before/crm-definitions" \
  pnpm --filter @nessie/admin exec node e2e/crm-records/definition-validation.mjs

CRM_FIELD_VALIDATION_ONLY=1 \
  CRM_RECORD_SHOTS_DIR="$HOME/.nessie/testing/comms-form-validation/after/crm-records-focused" \
  pnpm --filter @nessie/admin test:e2e:crm-records

COMMS_IMPORT_VALIDATION_ONLY=1 FORM_VALIDATION_EXPECT_INLINE=0 \
  COMMS_SHOTS_DIR="$HOME/.nessie/testing/comms-form-validation/before/import-focused" \
  pnpm --filter @nessie/admin test:e2e:comms-import --validation-only

COMMS_IMPORT_VALIDATION_ONLY=1 \
  COMMS_SHOTS_DIR="$HOME/.nessie/testing/comms-form-validation/after/import-focused" \
  pnpm --filter @nessie/admin test:e2e:comms-import --validation-only
```

The capture runner expects the local synthetic Comms fixture server and
Playwright browser setup described by the respective E2E guides.

CRM affiliation captures use `pnpm --filter @nessie/admin exec node
e2e/crm-records/affiliation-assignment.mjs` with `CRM_AFFILIATION_SHOTS_DIR`
set to the desired output folder. Set `FORM_VALIDATION_EXPECT_INLINE=0` when
capturing the 30f9 baseline.

SMS prepaid captures use `pnpm --filter @nessie/admin test:e2e:clients-sms
--prepaid-only`, with the SMS fixture running on the ports for that worktree.
Set `FORM_VALIDATION_EXPECT_INLINE=0` for the 30f9 baseline, where the disabled
button makes an empty submit unavailable.

Channel decision captures use `pnpm --filter @nessie/admin exec node
e2e/channel-decisions/validation-screenshots.mjs`; run the same capture helper
against 30f9 for the Before images.

Feedback captures use `pnpm --filter @nessie/admin exec node
e2e/index-consistency/feedback-validation.mjs`; set
`FORM_VALIDATION_EXPECT_INLINE=0` for the 30f9 baseline.

SMS component captures use `pnpm --filter @nessie/admin exec node
e2e/sms-form-validation/run.mjs`; set `FORM_VALIDATION_EXPECT_INLINE=0` for
the 30f9 baseline. The fixture uses a fake API client and asserts that neither
invalid flow writes an address or requirement answer.
