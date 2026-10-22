# Live directory UI evidence

Every pair retains the full original screen pixels, with Before and After labels added outside the captured content. The PR description embeds all pairs directly; this inventory is not a substitute for those embeds.

The headless browser uses actual base/final admin routes with controlled HTTP and activity transports. It proves rendered behavior and bounded reads. PostgreSQL producer tests, live UOA delivery, migration application and native-device behavior are separate evidence.

Core/Clients viewports: desktop 1280×800 and phone 390×844 (capture scale 2). Documents/Knowledge identity: 1280×900 and 390×900 (capture scale 1). Light theme and matching viewport sizes are retained within each pair.

## Source revisions

- core: Before `0fdb8e6a07f5f0313870c6b63485d9f0373bcec4`; After `a0b19cb53756b72496ed84b0083a7d6d0921b39a`; 66 pairs.

- clients: Before `0fdb8e6a07f5f0313870c6b63485d9f0373bcec4`; After `715b8610ea8ae948dba4eab028d9262a11bca172`; 48 pairs.

- knowledge-identity: Before `0fdb8e6a07f5f0313870c6b63485d9f0373bcec4`; After `8caacb2e87d73c1d3693b760a82121efb3739244`; 16 pairs.

- documents: Before `0fdb8e6a07f5f0313870c6b63485d9f0373bcec4`; After `bc312b5f7b`; 32 pairs.


The manifest records the original hashes, paired-image hashes, screen names and dimensions. Failure diagnostics are excluded. The final core browser rerun includes pending person-projection fencing; all 66 captures were pixel-identical to the original After frames. The manifest records both source revisions.

## Journey order

The manifest orders each viewport by its evaluation journey: agent/menu/detail/message and task references; Clients navigation, lists, mailboxes, channel choices and CRM stages; Documents tree operations, Get Info, standalone/Latest/Shared and root operations; stationary spreadsheet presence followed by Get Info → Sharing. Existing SSO base/final evidence remains in `../pr-1395-ui`.
