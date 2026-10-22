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

## Capture commands

```sh
CRM_FIELD_VALIDATION_ONLY=1 FORM_VALIDATION_EXPECT_INLINE=0 \
  CRM_RECORD_SHOTS_DIR="$HOME/.nessie/testing/comms-form-validation/before/crm-records" \
  pnpm --filter @nessie/admin test:e2e:crm-records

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
