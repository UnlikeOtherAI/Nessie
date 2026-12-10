# Materializing the 66df017 candidate inventory

Run the standalone materializer from a clean checkout of commit `66df01731f961cb37dbcf08893b75d01af6ab758`. Keep a copy of the script outside that checkout or under an untracked path. It has no product dependencies apart from the candidate's tracked files and its scorer module.

```sh
node /path/to/materialize-candidate.mjs --inventory > candidate-inventory.json
node /path/to/materialize-candidate.mjs --diff > candidate-key-diff.json
```

The inventory output is the scorer's input. Its SHA-256 is `58d8cf86b535deb553e35dda2b03a40262ee66c3a85927aedf113cb01f435bcd`. Both output modes refuse other checkouts and a dirty tracked tree. The materializer verifies the candidate commit and tree, the frozen inventory and census delta Git blobs, and the source anchors. [Full-key difference report](candidate-66df017-key-diff.json)

The resulting set has 1,109 cases. The original 1,028 cases lack 93 keys needed by this source census and contain 12 generic keys superseded by more specific cases. The report uses the scorer's dimension order: entry, transport, principal mode, operation, stage and audience. It includes the committed guest SMS, CRM watch, workflow publication and policy projection delta. New source traces cover legacy text mentions and invitation replay, configured policy choices and execution, exact computer session starts, voice-to-chat handoff, and contributor ancestry across nested runs and restarts.

The inventory records 38 unresolved classifications, including independent resource comparators for guest, delegated, service, session and voice-scoped principals. It also records two unsupported structured mention shapes on MCP. It establishes expected source coverage only. Run admission, allow and deny outcomes, and authorized effects still require independently collected receipts. The candidate scorer returned `OPEN` for this inventory with an empty plan and no captures.
