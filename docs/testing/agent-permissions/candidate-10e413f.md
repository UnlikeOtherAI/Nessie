# Permission inventory for candidate 10e413f577

The exact product revision is `10e413f57723b89d886e3466d3f563e8989a536f`, tree `d1038ceb5ae6694102e13957fe44c29d1efc33ee`. The scorer inventory has 1,187 cases and SHA-256 `be8eece4f21edfeae9de63d3a14c7d18b781a22c3bf8d68a003c38f9b66ed44e`, reproduced twice. The [key delta](candidate-10e413f-key-delta.json) adds 34 full keys, retains all prior keys and flags 357 previous keys for re-observation in the affected groups. The earlier inventories and their digests are unchanged.

Generate the prior inventory from the clean 66df017 checkout using [the earlier materializer](reconciled-66df017.md). Save the bytes to a separate file. From a clean checkout of 10e413f577, run the new materializer with its source manifest in the same directory. Keep those two files outside the candidate checkout or under an untracked path.

```sh
node /path/to/materialize-10e413f.mjs /path/to/prior.json --inventory > inventory.json
node /path/to/materialize-10e413f.mjs /path/to/prior.json --diff > difference.json
node /path/to/materialize-10e413f.mjs /path/to/prior.json --diff /path/to/prepared.json PREPARED_SHA256 > prepared-difference.json
```

The last form checks the revision, digest, and uniqueness of the independently prepared register. It reports exact missing and extra full keys in both directions. The historical register and the candidate's fixture descriptions establish family names and scenario scope. No candidate-shaped full-key prepared register or complete capture index was located in the reviewed files. The current delta reports missing and extra against the 1,153-case prior inventory. Prepared-register comparison remains open. To reconcile a subsequent candidate, version a new source manifest and materializer and rerun against the new clean checkout. Keep both published digests.

The [source manifest](candidate-10e413f-source.json) cites the current owner and comparator for each group. The executable diff lists each touched key, its operation and source, and its four required observations. The existing fixtures and prior component reports are labelled separately from exact-revision observations. No key is scored as passed.

- Paired Computer launches separate human sponsor settings, exactly scoped paired MCP and run-owned native broker starts, and no-second-start reconciliation. A public or paired credential cannot administer the sponsor setting. Keep unsupported standalone HTTP resume and autonomous REST-wait comparators explicit.
- Voice, Site Agent and nested work require live responsible-subject and exact occurrence checks. Voice chat descendants retain the chat parent and voice root. The existing session and paid-media attachment checks are continuations.
- Configured channel policy records the effective speaker and saved authorizer with the hidden kickoff. Contributing deliveries are checked again at effect time. A choice or accepted queue record alone does not establish the worker or provider effect.
- Reminder and research wakes retain their human-backed authoring or originating run. A service-only reminder request and a fresh paired launch without the current sponsor are no-start controls.
- BuildMe rechecks the integration link and team enablement during commit. Clients and guest review retain their original authorized context. Other service-only effects still need independent zero-start evidence.
- The ownerless private-space operation uses a signed-in human resource read and the worker's exact-space tool result under that same human. Source reuse before inference, version and membership confirmation before reply commit, and a recipient's filtered thread read have distinct receipt keys. A human API cannot substitute for the autonomous agent principal.
