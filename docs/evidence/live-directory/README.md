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

The manifest orders each viewport by its evaluation journey: agent/menu/detail/message and task references; Clients navigation, lists, mailboxes, channel choices and CRM stages; Documents tree operations, Get Info, standalone/Latest/Shared and root operations; stationary spreadsheet presence followed by Get Info → Sharing. The authority group continues through Organisation → Security, every SSO status and permission outcome, enterprise browser entry and simulated native handoff, local sign-in validation, then withdrawn research → separate creation → restored ordinary creation. Both desktop and phone journeys include their completion states.


## Authority integration comparison

The 58 authority pairs use actual main `317b8816ef` Before and product renderer
`95e9d268a9` After. Research assertions and completion captures use harness
`e99d407a64`; that commit changes no product renderer. There are 34 SSO pairs,
6 local sign-in validation pairs, and 18 research pairs.

The base has no SSO tab or Organisation doorway. Its corresponding Security
screen is the existing Audit log, with the same role and controlled empty audit
responses. It ignores enterprise entry intents. Research repair comparisons use
the old sign-in notice and ordinary composer because a separate repair intent
has no prior equivalent. The baseline reuses the held ordinary creation key for
the first repair and then loses that pending intent; the final harness asserts
independent repair keys and the original ordinary key through accepted creation.

All 220 pairs preserve original pixels and were visually reviewed. HTTP fixtures
control provider statuses, roles, failures and research creation responses;
native handoff uses a browser opener simulation. These captures do not prove
installed native behavior, external identity-provider certification, live webhook
delivery or production migration completion.
