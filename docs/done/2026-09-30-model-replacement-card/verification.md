# Unavailable personal model recovery

When a successful account catalogue omits an agent’s selected model, or the
provider explicitly refuses that model, the owner’s next interactive turn
shows a universal chat card. Its required dropdown contains the account’s
available models, using provider names or exact IDs. No model is preselected.
Colleagues see the notice but receive neither personal account options nor a
save action. The conversation is the home and the failed request is the doorway.

Confirmation refreshes account metadata without clearing entitlement denials,
then uses the shared selection validator, live edit authority and agent edit
lock. The card claim, model change, standing-policy suspension, audit entry and
response message commit together. Account, owner, credential generation and
previous selection must still match. Changed selections, disconnected accounts,
removed replacements, duplicate presses and failed discovery cannot overwrite
an agent or leave a card falsely resolved.

The committed response queues the card’s agent through the existing card-answer
path. Before ordinary context preparation, the worker verifies that exact
resolved card and selection and makes one isolated call to the newly selected
model. The disposable user turn is “Are you alive?”; it is never a Message,
checkpoint, memory or saved run goal. No tools or previous conversation enter
that call. Only the model’s actual reply is delivered through normal run
completion and metering. Empty output or provider failure cannot fabricate an
“I’m back” message. The original failed request is not replayed.

A failed catalogue lookup is not evidence of removal. It keeps the existing
refresh/reconnect notice. An empty replacement catalogue also keeps that notice.
An explicit context-capacity restriction is not model removal. A metadata cache
can delay discovery by at most its existing five-minute lifetime; the save always
fetches fresh metadata. The card expires after one day.

## Verification

- Targeted Turbo checks: 104 tests passed with zero skips; API, worker, admin
  and shared package type checks, root lint and seven-locale translation lint passed.
- Real database route tests: successful save and queued verification, duplicate
  press, concurrent selection change, changed credential epoch, inactive owner,
  failed discovery, removed replacement and retained provider denial.
- An additional focused Turbo run passed 26 API tests with zero skips, including
  the real database notification checks for private and public card responses.
  Agent configuration invalidation carries only the agent ID; response content
  continues through the channel disclosure rule.
- Worker tests: verified missing model versus discovery failure; isolated
  non-streaming probe with no tools or conversation; provider/empty-output failure.
- Seven-locale card construction, exact future model IDs and 35 model options.
- Headless Playwright uses the product’s universal card renderer and the shared
  card builder; desktop, phone and saved-state screenshots are beside this file.
  The renderer fixture simulates the response; database tests exercise real saving.
- Live account inference through the complete deployed recovery flow has not been
  exercised. Provider transport is covered by the existing subscription path.
