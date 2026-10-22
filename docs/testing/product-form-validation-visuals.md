# Product form validation screenshots

These headless journeys capture blank-submit validation at 1280×900 and
390×844 using the real admin components and synthetic fixture data. They write
screenshots outside the checkout when the artifact variables below point to an
external directory.

Each command accepts `--before` (append it to the command). In that mode the runner connects to an
already running app and API, skips starting its own server, and names the
screenshots `before`. Run it with the admin and API from base `30f9d27e89` on
the ports supplied through `NAV_E2E_ADMIN_PORT` and `NAV_E2E_API_PORT`. The
normal command names captures `after` and uses the current branch's app and
API where the suite owns server startup.

```sh
NESSIE_FORMS_ARTIFACTS_DIR=/tmp/nessie-form-validation \
  node admin/e2e/knowledge-document-ux/run.mjs
NESSIE_FORMS_ARTIFACTS_DIR=/tmp/nessie-form-validation \
  node admin/e2e/project-usability/project-team-channel.mjs
NESSIE_TASK_DIALOG_ARTIFACTS_DIR=/tmp/nessie-form-validation \
  node admin/e2e/task-dialog/run.mjs --validation-only
NESSIE_FORMS_ARTIFACTS_DIR=/tmp/nessie-form-validation \
  node admin/e2e/executor-coding-sessions/run.mjs
SITE_AGENTS_SCREENSHOTS=/tmp/nessie-form-validation \
  node admin/e2e/site-agents/capture.mjs
```

The knowledge journey covers shared-space creation and document creation and
editing. Request guards prevent blank submissions from changing fixture data.
The project journey captures project creation; the task dialog journey captures
ticket creation; executor sessions capture sharing; and the Site Agents journey
captures new and existing setup forms. The project journey uses separate 1280px
desktop and 390px phone pages so the form is captured after its responsive shell
has mounted at each width. It uses the running API and admin in both modes. The
other journeys start their own services in normal mode. Browser-native
validation bubbles are not included in Playwright screenshots, so a baseline
screenshot may show the form after submit with no visible bubble. Paired project form captures live under
[`form-validation-knowledge-project-coverage`](form-validation-knowledge-project-coverage/).
That directory also contains the CreateSpace desktop pair and final phone capture;
its README records why the base compact-layout state has no equivalent entry point.

Newsletter, signup, and contact-form fixtures cover campaign creation, duplicate and template names,
contact and signup form names, consent reasons, and challenge-provider keys. Set
`NEWSLETTER_ONLY`, `CONTACT_ONLY`, or `NEWSLETTER_FLOW` to narrow a run; set
`FORM_VALIDATION_EXPECT_INLINE=0` in a base checkout to capture the earlier disabled-submit state.

The Agent Store install journey is `AGENT_STORE_STEPS=install
AGENT_STORE_VIEWPORTS=desktop,phone node admin/e2e/agent-store/run.mjs`. Its
`--before` capture uses the app from base `30f9d27e89`; because the old Add agent
button is disabled while the name is blank, the matching baseline screenshot
shows the rejected state without an inline message. The After capture clicks
Add agent and shows the shared field error. Paired desktop and mobile states are
in [before](form-validation/product/agent-store/before/) and
[after](form-validation/product/agent-store/after/).

The fixed-seat plan change in the customer statement has paired invalid-seat
captures at both viewports: [base](form-validation/product/billing/before/) and
[final](form-validation/product/billing/after/). The baseline error sits below
the action rows; the final error is associated with and placed directly under
the seat field.

The existing `test:e2e:credit-budgets` journey now clicks Add budget with a
blank credit limit, asserts the field's error association and that no API write
occurred, then creates a valid budget. The invalid state at 1280×900 and 390×844
is captured in [Before](form-validation/product/credit-budgets/before/) and
[After](form-validation/product/credit-budgets/after/). The Before state keeps
Add budget disabled without saying which field needs attention.

The Specialist teams browser fixture captures Add specialist with both required
fields blank. Before screenshots show the old disabled button; After screenshots
show the shared inline errors, ARIA associations, and an enabled submit that
keeps the graph unchanged. Desktop and phone pairs are in
[Before](form-validation/product/specialists/before/) and
[After](form-validation/product/specialists/after/). Run
`node admin/e2e/specialist-teams/run.mjs` for After or append `--before` from
the `30f9d27e89` checkout for Before. Set
`NESSIE_SPECIALIST_TEAM_SCREENSHOTS` to choose the output directory.

The personal to-do editor now guards the same title and step requirements at
submit, shows field-associated errors, and leaves fixture data unchanged on an
invalid attempt. Focus this state with
`node admin/e2e/personal-todos/run.mjs --validation-only`; append `--before`
from `30f9d27e89` for the native required-control baseline. Set
`PERSONAL_TODOS_EVIDENCE` to choose the output directory. Matching 1280×900
and 390×844 captures are in [Before](form-validation/product/todos/before/)
and [After](form-validation/product/todos/after/).

The News editor fixture checks a blank new-article title against a synthetic
API client and captures the disabled blank baseline plus the submit-time
inline error at 1280×900 and 390×844. Run
`node admin/e2e/news-validation/run.mjs`; use `--before` in the
`30f9d27e89` checkout for the baseline. Set
`NESSIE_NEWS_VALIDATION_SCREENSHOTS` to choose the output directory. Paired
screenshots are in [Before](form-validation/product/news/before/) and
[After](form-validation/product/news/after/). The phone pair includes a
second scrolled state with the Create article action visible.

The browser-cloud fixture checks both account connection and browser address
submission with synthetic callbacks: blank API keys do not connect, and an
invalid address does not navigate. It captures both forms at 1280×900 and
390×844; append `--before` from `30f9d27e89` for native-control baselines. Run
`node admin/e2e/browser-cloud-validation/run.mjs` and set
`NESSIE_BROWSER_CLOUD_VALIDATION_SCREENSHOTS` to choose the output directory.
Paired evidence is in [Before](form-validation/product/browser-cloud/before/)
and [After](form-validation/product/browser-cloud/after/).

The Agent Store residual run covers remove reason, review note, rejection reason,
and install model errors at desktop and phone widths. Blank submits must leave
the write log unchanged and the final fields must expose their error through
`aria-invalid`, `aria-describedby`, and `role="alert"`. Run
`AGENT_STORE_STEPS=listing,review,install AGENT_STORE_SHOTS_DIR=docs/testing/form-validation/product-residual/before node admin/e2e/agent-store/run.mjs --before`
from base `30f9d27e89`, then repeat from the final checkout with the output
directory changed to `.../after` and without `--before`.

The focused `test:e2e:product-validation-residual` fixture captures a rejected
channel creation, an unavailable team address from the synthetic UOA response,
and checks that a hidden personal-plan model error has no dangling ARIA
reference. Run it on both checkouts with `--before` on the base; screenshots are
written under `docs/testing/form-validation/product-residual/{before,after}`.
