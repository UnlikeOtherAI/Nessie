# Permission inventory for candidate bff1fa9e

This freeze pins product `bff1fa9e81414dd5dbcb53242abcad8604abacb7` and tree `ee67e8fa3f1c8e7ad23ab00a78281841429e10d1`. It contains 1,292 cases. SHA-256 of the raw scorer inventory is `9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101`.

The [exact key delta](candidate-bff1fa9e-key-delta.json) has 32 keys absent from the 1,267-case predecessor, seven superseded predecessor keys and 31 reviewed in place. The output retains 45 unresolved dispositions and 11 unsupported dispositions. The earlier file, digest and observations remain unchanged.

Pass the exact [f686ed5d predecessor](candidate-f686ed5d.md) as raw bytes. The materializer reads the pinned Git object and verifies its tree and the predecessor digest.

```sh
node /path/to/materialize-bff1fa9e.mjs /path/to/inventory-f686ed5d.json --inventory > inventory-bff1fa9e.json
node /path/to/materialize-bff1fa9e.mjs /path/to/inventory-f686ed5d.json --diff > diff-bff1fa9e.json
```

## Source boundaries

- **01.08 shared Personal Assistant.** Placement requires the owner's current authority. The worker checks the exact placement, all retained requester contributions, and owner proof. The disclosure projection intersects the shared scope. Compare the requester's and owner's signed resource reads separately. The room presence has a reduced tool set even when both people are admitted. The completion writer locks the live placement and contributors before the room reply. Withdraw requester membership and owner placement independently, and hold legacy placements without a current owner proof.
- **17.04 managed session action.** The [source disposition](coding-continuation-f686ed5d.md) contributes six keys for action submission, status, replay, invalid standalone resume, daemon offer and signed effect authority. A daemon offer or signed decision alone cannot prove native execution. The previous 04.04 Computer starts and 16.02 Nessie checkpoint continuation keep their own entries.
- **01.12 and 01.13 weekly reuse.** The established grant owner and scheduler keys remain. Channel search, root-specific replies and withheld writes distinguish the signed-in member, paired human credential and requester-free native agent. Compare each committed snapshot by ID. Paired ticket comments need a write-enabled human credential and keep current read scope separate. Removing ticket write permission while preserving snapshot and ticket reads must leave comments unchanged. Requester-free native chat cannot use that human ticket authority. Its denial control is distinct from an independently entitled native agent's continued access to the original room posts.
- **Evidence scope.** This is a prospective source census. Prior measured comparisons do not establish observations at this product revision. No pre-test plan or runtime result was created from those observations.

Only source-facing materialization ran for this handoff. Execute any qualified runtime comparison independently on the coordinated verification host.

## Restrictions on scoring two proposed operations

Keep the frozen keys and digest above for runs that already reference them. Two proposed positive operations name a different interface from the one available to the stated principal.

- In 01.08 the owner can read a permitted page through their signed HTTP session. A PA placed in a shared channel cannot call `kb_page_read` there. The tool registry removes it even when the owner has page access. Test the room content supplied to the PA, the actual tool list and the requester’s view of the posted reply. A direct call to the private reader downstream of the registry cannot qualify a positive for `pa-owner-with-live-room-requester / read-source-page`. The same restriction applies to the room-presence variant of the `private-owner` page-read key. [Presence tool policy](../../../worker/src/run/tool-policy.ts) · [Two-person fixture](../../../worker/test-harness/shared-pa-presence.test.ts)
- In 01.13 Fern can post a normal run reply in the bound thread without an effective user. The explicit `send_message` tool requires an acting user. The weekly fixture reads each post through Fern’s native history tool and calls the reply writer with its root ID. This exercises the writer, while `native-message-tool / quote-committed-count-in-original-post-thread` remains unqualified. Use the ordinary worker completion path for the positive in the next freeze and retain the explicit tool refusal as a separate control. [Completion writer](../../../worker/src/run/execute/completion.ts) · [Message tool](../../../worker/src/run/pa-tools/message-delivery.ts) · [Weekly agent fixture](../../../api/test/fixtures/weekly-publication-agent.mjs)
