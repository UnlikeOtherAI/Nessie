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


## Task Set creation form

The blank create action now runs the schema at submit time and shows all required-field errors under their controls; no request is sent. The runner verifies the submit stays in the form and then creates a valid set before exercising item creation. The baseline kept the action disabled and did not show errors. Screenshots use the same Task Set fixture at both widths.

### Before and After — 1280px

![Before: blank Task Set create form, desktop](before/task-set-empty-create-1280.png)
![After: blank Task Set create form with inline errors, desktop](after/task-set-empty-create-1280.png)

### Before and After — 390px

![Before: blank Task Set create form, phone](before/task-set-empty-create-390.png)
![After: blank Task Set create form with inline errors, phone](after/task-set-empty-create-390.png)

## Platform Skills create dialogs

The paired fixture imports `SkillDetailsDialog` and `SkillCategoriesDialog` directly. The baseline skill dialog uses browser-required controls and the baseline category action stays disabled while blank; the final dialogs show field errors on submit. The journey checks that an invalid skill does not invoke `onSave` and that an invalid category makes no API request. At 390px the base category dialog is clipped by its existing layout; the captured blurred backdrop shows that the form is not reachable on that device in the base revision.

### New skill — Before/After at 1280px and 390px

![Before: blank new skill form, desktop](before/platform-skills/new-skill-empty-1280.png)
![After: new skill form with inline errors, desktop](after/platform-skills/new-skill-empty-1280.png)
![Before: blank new skill form, phone](before/platform-skills/new-skill-empty-390.png)
![After: new skill form with inline errors, phone](after/platform-skills/new-skill-empty-390.png)

### New category — Before/After at 1280px and 390px

![Before: blank category form with disabled action, desktop](before/platform-skills/new-category-empty-1280.png)
![After: blank category form with inline error, desktop](after/platform-skills/new-category-empty-1280.png)
![Before: blank category form with disabled action, phone](before/platform-skills/new-category-empty-390.png)
![After: blank category form with inline error, phone](after/platform-skills/new-category-empty-390.png)

## Research Brief question

The base composer form disabled **Plan with DeepWater** for a short question, so no submit-time message could appear. The final form keeps the action available, shows the question-length error beside the field, and sends no request. The focused runner is `admin/e2e/research-brief/validation-screenshots.mjs`; it opens the real Research Brief component separately at each viewport, checks no request on invalid submit, and supports `--before`/`--after`. In the base 390px capture, the dialog body is clipped by the original dialog layout; the blurred backdrop is the exact rendered state, so the invalid field is not visible at that size in the base revision.

### Before and After — 1280px

![Before: short Research Brief question, desktop](before/research-brief/invalid-topic-1280.png)
![After: short Research Brief question with inline error, desktop](after/research-brief/invalid-topic-1280.png)

### Before and After — 390px

![Before: Research Brief dialog clipped at phone width in base revision](before/research-brief/invalid-topic-390.png)
![After: short Research Brief question with inline error, phone](after/research-brief/invalid-topic-390.png)

## Coverage matrix

| Changed surface/state | Before/After desktop + phone | Evidence or disposition |
| --- | --- | --- |
| Research Brief new question | Captured | Focused real-component fixture; base mobile dialog is clipped, documented above. |
| Task Set create form | Captured | `validation-screenshots.mjs`; blank form and corrected create. |
| Task Set item | Captured | `validation-screenshots.mjs`; blank submission/no write and corrected item. |
| Platform skill create and category create | Captured | `validation.mjs` imports the actual dialogs. Baseline skill fields use native required controls; baseline category Add is disabled. Final dialogs show shared inline errors; invalid writes remain at zero. |
| Board create | Captured | `board-create-validation.mjs`; paired actual-component blank states at 1280/390, baseline silent-disabled submit vs final inline `Required`, zero writes. |
| Trigger editor, ticket refusal | Existing trigger fixture captures both widths | `ticket-refused-*` state is captured by `admin/e2e/agent-triggers/run.mjs`. |
| Trigger name and document/event/internal/social required fields | Static review only | Explicit payload validation / shared field errors; no paired invalid-state evidence in this tranche yet. |
| Inference profile | No browser-native constraint | `noValidate`; creation stays disabled until name/model are chosen. |
| Shared decision question | Existing channel-decisions fixture | Explicit field error and no-write path are exercised in its runner. |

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

### Before and After — Board create

#### 1280px

![Before: blank board create dialog, desktop](before/board-create/empty-1280.png)
![After: blank board create dialog with inline error, desktop](after/board-create/empty-1280.png)

#### 390px

![Before: blank board create dialog, phone](before/board-create/empty-390.png)
![After: blank board create dialog with inline error, phone](after/board-create/empty-390.png)
