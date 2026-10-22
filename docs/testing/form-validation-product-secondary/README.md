# Product form validation audit

## Task Set item creation

Creating a Task Set item with blank instructions used to submit the request. The API accepted the blank item, closed the dialog, and left an unusable row in the set. Creation now validates before calling the mutation, marks **Item instructions** invalid, and shows a localized message through `FormField`. The existing JSON input guard remains: malformed JSON has an inline message and cannot be submitted. Editing an existing item keeps its prior autosave rule and message.

The focused runner is `admin/e2e/task-sets/validation-screenshots.mjs`. It uses the real Task Set create/detail pages with a controlled in-memory API fixture. Run it in a checkout with built workspace dependencies and free ports:

```sh
NAV_E2E_API_PORT=6970 NAV_E2E_ADMIN_PORT=6971 \
  CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  node admin/e2e/task-sets/validation-screenshots.mjs --after
```

`--before` captures the same journey with product source at `30f9d27e89`. The baseline runner and localization setup were copied into a separate detached checkout; the application components remained at the base commit. The paired screenshots include the submit outcome and the following item-list state at 1280px and 390px.

### Before — 1280px

![Task Set item list after empty instructions were accepted — Before, desktop](before/task-set-empty-item-1280.png)

### After — 1280px

![Task Set empty instructions error — After, desktop](after/task-set-empty-item-1280.png)

### Before — 390px

![Task Set item list after empty instructions were accepted — Before, phone](before/task-set-empty-item-390.png)

### After — 390px

![Task Set empty instructions error — After, phone](after/task-set-empty-item-390.png)

The recovered flow is also captured at both widths: before has the unintended blank row beside the corrected item; after has only the corrected item.

![Task Set recovered item list — Before, desktop](before/task-set-item-added-1280.png)

![Task Set recovered item list — After, desktop](after/task-set-item-added-1280.png)

![Task Set recovered item list — Before, phone](before/task-set-item-added-390.png)

![Task Set recovered item list — After, phone](after/task-set-item-added-390.png)

## Static audit disposition

The following surfaces were reviewed for native browser constraints, silent invalid submission, and errors outside the shared field renderer. No remaining native validation bubble or product-specific error presentation was found, so they were not changed in this tranche.

| Surface | Disposition |
| --- | --- |
| Research Brief create | Explicit schema validation renders beneath the affected fields before any request. |
| Inference profile | The create dialog uses `noValidate`; the name and model are marked required and creation stays disabled until both are set. Existing profiles save on change and hold incomplete values. |
| Platform skills | New skill/category forms use `noValidate` and submit-time `FormField` errors; existing detail edits show held-field errors and save only complete values. |
| Task Set form | Uses `noValidate`, explicit schema checks and shared `FormField` errors. |
| Task Set item | Blank creation fixed here. JSON syntax is shown inline while the Add button stays disabled, so malformed JSON cannot write. |
| Agent triggers | Schedule, document, ticket, internal-event, and social-comment paths use explicit payload validation and the shared inline error renderer. Save-blocked states are accompanied by field errors. |
| Board creation | Uses `noValidate` and an attempted-submit name error through `FormField`. |
| Shared decision question | Question fields use explicit schema validation and `FormField`; invalid edits are not saved. |
| Policy page | `FormField required` supplies the required label marker; controls have no HTML `required` attributes, so the form has no browser tooltip gate. Server refusals map to fields. |
| Banner editor | Save-on-blur holds empty text and renders its required-field message inline. |
| Folder and space settings | Autosave editors hold empty names and render `FormField` errors; they do not use browser form validation. |
| Rich text editor | No required form control; the `required` match is documentation for an editor extension. |
| Board settings | Save-on-blur name validation is rendered through `FormField`. |
| Notification preferences | Controls autosave outside a form; incomplete quiet hours do not produce a request. |
| App edit dialog | Explicit actions, no HTML required attributes; mutation validation is mapped through `FormField`. |
| Agent card blocks | Controls are outside a form and use explicit `aria-required` / field-error wiring. |
