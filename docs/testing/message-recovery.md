# Message commit and agent wake recovery

A person's accepted chat message and its agent wake share the existing
Postgres transaction. `createThreadMessage` links only that sender's unlinked
uploads and queues the canonical `enqueueOrchestrateDecide` job before commit.
The job keeps `orchestrate:<messageId>` as its idempotency key and the original
authorizer, selected team, mentions and optional credit ceiling. Ticket steering
and waiting-card answers retain their own transactional wake paths. An
informational “also send to channel” reply copy queues no second wake.

Realtime publication is a logged, best-effort post-commit step. A failed publish
cannot lose the durable wake or turn an accepted message into a failed send.
If queue insertion fails, the message and attachment links roll back together.
Retrying the same draft then creates one message and one wake. If the original
commit succeeded but its HTTP response was lost, the same client key returns
that message without repeating delivery, even after the original job finishes.

The composer retains the exact client key and draft on an uncertain network,
server or invalid-response failure. A fresh HTTP 4xx refusal is explicit. A
refusal during a retry does not settle the earlier attempt's uncertain result.

An acknowledged send inserts the server's message into the owning feed cache
before the composer removes its temporary bubble. This applies to ordinary
chat, reply panels, new-message delivery and agent-conversation opening. A
history read already in flight is cancelled before that handoff so its older
snapshot cannot erase the accepted message. The normal entitled history read
still refreshes the feed. Pending bubbles are never retired by matching text:
two identical sends are separate attempts. A restored attempt clears only on
a readable message by the same author with the same client key, thread and
reply root, or on successful delivery. Text, timestamps and file counts do
not prove delivery. The reply-broadcast fixture’s `?scenario=similar` case
checks that an unkeyed lookalike leaves Retry and the original audience intact.

For a delayed web receipt, run the reply-broadcast fixture with
`?delivery=handoff` from both Inbox and the channel panel. Leave the first
POST open, switch views and refresh reply history. After the matching row
unlocks the editor, save another draft with the channel copy selected. Release
the original response and reload. The second draft and its audience survive,
and the fixture records only one POST. An editor that has closed can only
settle its own stored attempt in the same team session.

The agent home delivery test also leaves during the initial conversation
lookup and after posting. The first case keeps the draft editable without
sending. The second retires the accepted message. Neither case should
navigate back to the conversation.

For suggested questions, hide Messages during the lookup, then return and
choose another suggestion. Only the second lookup may post. Switch agents
before its response arrives and check that the new page keeps its own URL,
busy state and errors. A question sent without leaving opens its conversation.

## Browser handoff gate

Run `pnpm --filter @nessie/admin test:e2e:composer-send-recovery` locally and
headlessly on the worktree's own ports. It renders the shared composer and
message feed over a deterministic API fixture. Held history reads cover
acknowledgement without a visibility gap, an older snapshot arriving after
acceptance, identical text sent twice, and new-conversation navigation before
history resolves, alongside the existing uncertain-delivery retry journeys.
The second identical send counts as delivered once the pending bubble is gone,
both messages remain and the editor is empty and unlocked. Immediately type
`@Goal` and pick **Goal helper**. The choice must stay available after the
previous send took focus away. The retry must carry the same agent identity.

On **New message**, submit a draft over the character limit before choosing
a recipient. **Cancel** keeps the whole draft. Submit again and choose
**Insert first** to shorten it in place. Neither choice uploads a file,
starts a conversation or sends a message. Submit the shortened draft
without a recipient to see the missing-recipient warning.

Try sending a short draft before choosing a recipient. The
warning clears as soon as you choose Taylor. Removing Taylor and trying again
brings the warning back. Selecting Taylor again keeps the draft and makes no
conversation or message request until you send.

Search for an unknown recipient after retrying either directory read. On the web,
move to the message and check that **No matches** disappears immediately. Return
to **To** to see the same search. Edit the message and search for an emoji.
The recipient notice stays closed. Tab from **To** onto a matching suggestion,
pause and press Enter. The new chip appears and focus returns to **To**.
Also keep a second tab in front with browser focus emulation off. In the
background tab, activate **To** and search for Taylor, then an unknown name.
Both the suggestion and the empty result must work without CSS focus. Activating
or editing the message still dismisses the recipient notice.

Open the same fixture with `?failStart=1`. Select Taylor and send a draft.
The first room lookup fails before any message is posted. The address and
text must remain editable after the error and after reopening New message.
Removing Taylor clears the start warning. Add Taylor back and reopen the
draft with `?directory=inactive`. Enter must leave the draft intact and
make no request. With `?directory=people` and `?directory=agents`, retry the
failed read. Check the original address and text before submitting again.

The next lookup succeeds. A lost response to the message itself must still
lock the address and offer the original send for retry.

Phone and desktop screenshots are saved under
`NESSIE_COMPOSER_RECOVERY_ARTIFACTS_DIR` when set; use an evidence directory
outside a disposable worktree.

## Focused gate

On a dedicated migrated database, export `DATABASE_URL`, `TZ=UTC` and the CI
fixture encryption ring described in [the testing standard](../standards/testing.md),
then run:

```sh
pnpm exec turbo run test:context-integration --filter=@nessie/api --concurrency=2
```

The gate includes `message-wake-recovery.test.ts`: real Fastify routes and
Postgres transactions with injected publication and queue failures; successful
and concurrent same-key replay; completed-job replay; and reply broadcast
isolation. Existing message idempotency, attachment ownership, waiting-card
and delegated-system-DM tests remain in the gate. Direct message service fixtures
also retain their authorizing sender/team capture, canonical transactional queue
lookup and scoped wake cleanup: atomicity, mentions, agent conversations and
executor conversation/lease resumption. A real transaction rejects a missing
agent-wake authorizer and rolls back its message and attachment links. All three
production callers (typed send, conversation opening and voice hand-off) supply
the request's capture; voice retains its distinct authorship marker behavior. These tests establish source
recovery behavior; they do not identify the cause of an unrelated live transport
failure whose retry succeeded.
