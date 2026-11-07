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
| Before, HubSpot field definition required, desktop 1280 | After, HubSpot field definition required, desktop 1280 |
| Before, HubSpot field options required, phone 390 | After, HubSpot field options required, phone 390 |
| Before, DeepCRM reference target required, desktop 1280 | After, DeepCRM reference target required, desktop 1280 |
| Before, DeepCRM reference target required, phone 390 | After, DeepCRM reference target required, phone 390 |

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
| Before, empty DeepCRM record type, desktop 1280 | After, DeepCRM record type with inline required errors, desktop 1280 |
| Before, empty DeepCRM record type, phone 390 | After, DeepCRM record type with inline required errors, phone 390 |
| Before, invalid JSON property key, desktop 1280 | After, JSON property key with inline error, desktop 1280 |
| Before, invalid JSON property key, phone 390 | After, JSON property key with inline error, phone 390 |
| Before, missing JSON property label, desktop 1280 | After, missing JSON property label with inline error, desktop 1280 |
| Before, missing JSON property label, phone 390 | After, missing JSON property label with inline error, phone 390 |

## CRM affiliation end date

For both CRM providers, the runner sets an affiliation start date and submits
an end date before it. The base form is browser-invalid because the end-date
control has a `min`; the final form reports the date error inline.

| Before | After |
| --- | --- |
| Before, HubSpot end date before start, desktop 1280 | After, HubSpot end date before start, desktop 1280 |
| Before, HubSpot end date before start, phone 390 | After, HubSpot end date before start, phone 390 |
| Before, DeepCRM end date before start, desktop 1280 | After, DeepCRM end date before start, desktop 1280 |
| Before, DeepCRM end date before start, phone 390 | After, DeepCRM end date before start, phone 390 |

## Contact import

The workbook header is submitted empty and with an out-of-range column at both
viewports. Creating a new list with an empty name is reachable from desktop;
the mobile web tab bar does not expose the list creation menu, so there is no
mobile screenshot for that state.

| Before | After |
| --- | --- |
| Before, import header required, desktop 1280 | After, import header required, desktop 1280 |
| Before, import header out of range, phone 390 | After, import header out of range, phone 390 |
| Before, new contact list name required, desktop 1280 | After, new contact list name required, desktop 1280 |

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
| Before, empty SMS form, phone 390 | After, empty SMS form with inline errors, phone 390 |
| Before, empty email form, desktop 1280 | After, empty email form with inline errors, desktop 1280 |

The paired folders also include SMS and email states at the other viewport
widths.

## Connected mail compose

The mailbox and Gmail composers are opened empty and submitted at both widths.
The 30f9 base already used custom submit-time recipient validation without a
native `required` control; this change adds `noValidate` explicitly and keeps
the same visible inline error.

| Before | After |
| --- | --- |
| Before, Gmail empty recipient, desktop 1280 | After, Gmail empty recipient, desktop 1280 |
| Before, Gmail empty recipient, phone 390 | After, Gmail empty recipient, phone 390 |
| Before, mailbox empty recipient, desktop 1280 | After, mailbox empty recipient, desktop 1280 |
| Before, mailbox empty recipient, phone 390 | After, mailbox empty recipient, phone 390 |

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
| Before, prepaid amount empty, desktop 1280 | After, prepaid amount empty, desktop 1280 |
| Before, prepaid amount zero, phone 390 | After, prepaid amount zero, phone 390 |

The paired folders also include both validation states at the other viewport.

## SMS short-choice and business address fields

A focused synthetic fixture renders the actual `RequirementField` with a
short select choice. On submit, both revisions block a write; final marks the
choice group invalid and links it to the small inline message. The 30f9 state
shows the older boxed error.

| Before | After |
| --- | --- |
| Before, SMS short choice required, desktop 1280 | After, SMS short choice required, desktop 1280 |
| Before, SMS short choice required, phone 390 | After, SMS short choice required, phone 390 |

The same fixture renders the actual `BusinessAddress` component with an empty
new address. On 30f9 Save remains disabled and the legal Replace route cannot
reach this form, so the baseline pair records that empty state without a
submit. Final allows the click and shows inline errors; the fixture confirms
no address request was made.

| Before | After |
| --- | --- |
| Before, empty business address form, desktop 1280 | After, business address field errors, desktop 1280 |
| Before, empty business address form, phone 390 | After, business address field errors, phone 390 |

## Channel activation

The synthetic mailbox is added, synced, assigned a reader, and its empty
activation form is submitted. The base form is browser-invalid because the
date and handover fields are `required`; final renders two inline required
messages. The captured journey continues with valid handover data and reaches
the activated state.

| Before | After |
| --- | --- |
| Before, empty channel activation, desktop 1280 | After, channel activation errors, desktop 1280 |
| Before, empty channel activation, phone 390 | After, channel activation errors, phone 390 |
| Before, valid handover details, desktop 1280 | After, valid handover details, desktop 1280 |
| Before, channel activated, desktop 1280 | After, channel activated, desktop 1280 |

## Channel decision outcomes

The shared channel decision editor rejects duplicate outcome IDs. The base
shows its red alert above the outcomes; the final version places the same
message directly under the invalid outcome name and links the error to the
options group. Each viewport is captured after re-entering the same invalid
state because switching between desktop and phone remounts the editor.

| Before | After |
| --- | --- |
| Before, duplicate decision outcome, desktop 1280 | After, duplicate outcome error beneath field, desktop 1280 |
| Before, duplicate decision outcome, phone 390 | After, duplicate outcome error beneath field, phone 390 |

## Feedback composer

The empty feedback dialog is reached from the index fixture at desktop and
phone widths. The 30f9 submit control is disabled; after it accepts the
attempt, both required fields show their inline messages.

| Before | After |
| --- | --- |
| Before, feedback composer empty, desktop 1280 | After, feedback required errors, desktop 1280 |
| Before, feedback composer empty, phone 390 | After, feedback required errors, phone 390 |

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
