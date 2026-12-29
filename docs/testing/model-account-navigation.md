# Agent model account navigation

The real shared `AgentModelField` account doorway is exercised in its owning consumers:

- NewAgentFlow: direct chooser without levels and More options with configured levels.
- AgentPage → Settings: editable direct chooser, editable More options, reader model-only and built-in model-only layouts.
- InstallListingDialog: Store card and listing-page entrypoints.

### Retry the model levels

The Settings cases in `test:e2e:agent-setup -- --settings-only` use
`/e2e/agent-setup/index.html?scenario=settings&level-error=once` to refuse the
first levels request. The saved level is Medium. Expect a load error with
**Retry** and no warning that the model is gone. Retry restores the Medium
card without saving the agent. Repeat with `&current=custom`. The private
selection remains available during the outage and stays selected after Retry.
The `levels=none` case is a successful read and offers no Retry.

On iOS and Android, use the same two saved agents and a synthetic failure on
the first `GET /api/v1/inference/tiers`. Retry in **About** → **Model** and
check the selected level or personal model. No agent or funding write should
occur. On a new agent, choose an available personal model before retrying
and check that the default level does not replace it.

### Restore a new agent with web access off

In an isolated fixture partition, open
`/e2e/agent-setup/index.html?scenario=new&mode=configure`, enter a name,
choose **High** and switch off **Search and read public web pages**.
Reopen that URL with `&tools-error=once` appended. This visit preserves
the draft and refuses the first built-in tool read. **Create agent**
must stay disabled. Switch to **Create** and press **Retry** there.
Return to **Advanced** and check the name, level and web switch.

`test:e2e:agent-setup -- --draft-tools-only` uses the synthetic create
endpoint to check all three web tools are still off in the submitted
policy. It checks that Retry leaves the successful connector read alone.
On iOS and Android, leave and reopen New agent in the same session
with the tool list unavailable, then retry after restoring the read.
An untouched draft needs no tool choices to be restored.

### Retry personal models on a private draft

Run `test:e2e:agent-setup -- --personal-only` or open
`/e2e/agent-setup/index.html?scenario=new&mode=configure&personal=1&private-error=once`.
Name the draft, choose **High** and turn off **Shared with the team**.
The personal models request fails once. **Retry** should leave the name and
level in place. Find GPT-6.1 Sol under **More options**. Turn sharing on and
check that the personal choice disappears. Leave the draft unsaved.

Repeat with `&levels=none&catalogue=unavailable`. The direct picker should
recover even when no other models load. On iOS and Android, refuse the first
`GET /api/v1/agents/models?scope=private_create` in a synthetic session and
repeat both cases. Switching to a team draft during Retry must leave no
personal choices or private error. Neither recovery should create an agent.

### Retry a saved model list

In the same personal-model journey, use
`/e2e/agent-setup/index.html?scenario=settings&current=personal&personal=1&levels=none&catalogue=once`.
Check **About** → **Model**. The list failed to load, so the page should
offer **Retry** and avoid saying the computer or account is unavailable.
Retry restores GPT-6.1 Sol on the same computer. With
`?scenario=settings&current=custom&catalogue=once` the levels stay visible
and the personal choice returns without opening **More options**. Neither
case should write to the agent. Repeat on iOS and Android with a first-read
failure on `GET /api/v1/agents/models?agentId=…`.

Use `?scenario=settings&current=personal&levels=none` for a successful
response with the saved computer missing. The repair link should lead to
**Connected accounts**. Add `&catalogue=unavailable` for a persistent read
failure. Retry should remain available after the second refusal.

### Account doorways

Run `pnpm --filter @nessie/admin test:e2e:model-account-navigation` locally on the development host. `MODEL_NAV_EVIDENCE_DIR` must be an absolute directory outside the checkout. `MODEL_NAV_PHASE=before` runs the baseline characterization; the default `after` asserts the repaired contract. `MODEL_NAV_CASES` optionally narrows the creation/install runner during diagnosis. `MODEL_NAV_MENU_ONLY=1` refreshes only the doorway-visible menu frames and does not overwrite passing journey results. The creation/install and Settings runners use 1280×900 and 390×900 touch, Nebula, en-GB and reduced motion.

The fixtures import actual production consumers and navigation providers. The actual single-layout viewport on phone and split-column viewport on desktop retain route layers. Only API responses and initial session are deterministic. The baseline popup remains a real browser-created document at the canonical Accounts URL, redirected by the test transport into the actual ConnectionsPage fixture. No `window.open` replacement is used. This proves UI navigation with synthetic account responses, not OAuth linking, authentication, native WebView behavior or a live provider connection.

Creation/install assertions include original edited form, model menu, Accounts, return and draft preservation, immediate departure before the local debounce, normal modal close/reopen, normal creation completion at the actual DM preview, its Edit agent destination, bounded preview-failure fallback to AgentPage, and successful install completion at AgentPage, history Back without reopening a completed install, and a fresh form after clearing. Baseline records the existing popup preservation, new-agent discard guard, ordinary install Back retaining its local dialog, document restart losing an unowned baseline dialog, and Cancel/reopen losing install choices. The runner manually re-enters the same choices before baseline completion so existing completion and fresh-form states match the final journey. Existing-agent settings cover the account doorway and unchanged name/model after return; they do not claim new creation or installation behavior.

Before captures must use actual product sources from PR base `c004348f7c26cf22320839e6be87bbb18ed1874b` with the same final fixture harness. Final source and completed run results belong in the evidence manifest. Failure screenshots are diagnostics and are not passing evidence. Browser suites run locally, never in CI.

The final-only bounded team-prefix journey mounts the actual consumer under React Router basename `/support-team`, then asserts Accounts and Back each retain exactly one prefix. Historical popup captures remain on the original base contract; this check does not claim to retest team admission or SSO.

Cross-section returns use the production shared history API against the memory router. They are history POP assertions, not claims that the route header Back returns to the origin; the normal preview → Edit agent → header Back returns to the preview context. The fallback header Back reaches Agents. Fresh-form reset then uses explicitly labelled test navigation through `useOpenRoute`, rather than claiming a shell doorway in this fixture.

Final DOM checks verify the model label controls its input, model/listbox/error IDs are unique, and any described error target resolves once. When capability cards coexist with More options, `agent-model` remains the Design Assistant's group anchor and the nested chooser uses `agent-custom-model`; direct/model-only layouts keep their existing input anchor. These checks do not induce an API error state.

The runners enable the existing agent-setup/store fixture flags. Those flags resolve schemas, client-core, screen-bar and billing protocol directly from workspace source, avoiding stale built package output during exact-base/final comparison. Ordinary production bundles retain their existing dependency resolution and omit these opt-in fixture entries.

`node admin/e2e/agent-setup/account-scroll.mjs` is the bounded retained-scroller probe. It uses the actual single viewport at 390 by default; set `MODEL_NAV_SCROLL_WIDTH=1280` for the split-column policy. It asserts catalogue DOM identity, scroll retention through Accounts/Back/Cancel and ordinary Back retaining the dialog. It does not claim a whole Admin-shell cross-section test.
