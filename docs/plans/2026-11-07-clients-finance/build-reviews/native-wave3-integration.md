# Native workflow source integration ledger

All twenty wave-3 handoffs are present on the integration branch. Every destination
commit below is an ancestor of the recorded integration HEAD; every path changed by
each source commit is present. This verifies source retention, not requirement or
runtime acceptance. The settlement contract was deliberately moved to the shared
schemas package and its original API path re-exports that exact definition.

| Section | Worker source commit | Integrated commit |
| --- | --- | --- |
| 01 | d47e5ba1803c813cf3dac590053641418190b5f4 | 4c8244cab3922d6d6405ef12b159aebac6c020ab |
| 01 record | 77f2ab8bd7a07c3b65ae8f0c212dc19df753fe65 | cc46c860e10e8468e4cfdb229c22790112dee23e |
| 02 | 74d0422e4cd6a28b882e10fef9e5fe492a9c206b | 5562043a8adfbdd5a808819d2e3cc0f37aa4c394 |
| 03 | 5d601bf87e6f5b84104d36dbc8be66c8a57f9ac1 | 26ec6606d5475bcba944f28af1c982fff0300e71 |
| 04 | a1c7a9c9ca358fbf2e784a2391b213547e0e7aef | 58d95eb570f4d52f0585f132c9afce0224a9a46c |
| 05 | 41dca5fa78a0f42a65fbd43a51562478f7d7c5e2 | d0c668de15e262e578c686633500bcef8eb1a164 |
| 06 | ac93f79400e7a9812bada8c33152ba0575176559 | 0c2d55593757129d1a189537472150d184e34802 |
| 07 | fe49fabfc2a8e1dd29ae6452e91c29a7780e061a | 4c7abc3b5069d70c39c4d0b04f859ccbe10b3c06 |
| 08 | fe58a7dbe998df310c20d200dcd95209c3a251ec | 45fe89c9afc771a87a49e96e296787fd0de16e8d |
| 09 | 4fe629225fb146e490d4345b073ba8aa6e370d16 | aee448bbd28a0bdac4d08f91b05f2757e26752b2 |
| 10 | 2c97fcd8f5a8197292d2edb2507011ea1b3a7d1c | 6517a59ab0964218632882b219017aa4b8e2c62b |
| 11 | 347e346b4a4f335724bb42cbb5e946d1990927f9 | 267b9de99044d6fc4276d346c3ac24eefc5897df |
| 12 | 5acc126c9b8080726ee4f4e04ebb8922e6565504 | 6541a33e3eb8956a9741017690cf6f8654d7d472 |
| 13 | ca8f49809fe1c4fb2256669125bfab2b61c53877 | b64195bb5089b352475e4950f7da4d4838616237 |
| 13 wait | 4316b6c71b2e56ab757fecf11093ed50d8dae045 | cb6ae09e4b5754055c1cebe058912f34e059b141 |
| 14 | c2b97b58c2e65f326490465ae029c55df7eb93eb | 0a09872ce01f5247180569f12778732c0203bb73 |
| 15 | 31156ad8952f366ead6ca1941587799eb23e50f3 | 9bc17343820f49b3fbb18a7822d5dbd9f8bd4dfa |
| 16 | de09d2c3ed53f8be4434ebcb0d97732a92694421 | 49ccb8468e499f5e4a3fc2c5ee8effcffd56f600 |
| 17 | 79e3078d0328612390d16f4bfcc4a8d7a95327a6 | 0f29c9aec27cde760c73ce6368f76be4c7cb1af0 |
| 18 | 7bd69c238fca9958e51f56b17489f3c3291058e6 | 3efea0d1513dba477ac42dd6c03de10c3170df35 |
| 19 | d3e495fb09643612744605a6bffac9214025a2fd | e4e25e3480f9242e69878a606496ba82c1eb60ff |
| 20 | a44cb3298ad0416afb407ca450d677105cfc5fa8 | e946f89fa460da479805bde516ce78215553569b |

The additive Prisma append conflicts for legal and artifact models preserved all
dispute, lifecycle and artifact model blocks. Later parent commits add their scoped
backrelations and explicit composite unique keys. Owner 16 lockForCommit remains
on PreparedFinanceNativeAccess after integrating owner 15. All worker SQL candidates
remain unchanged; parent changes are in the separate unapplied integration candidate.

Source retention audit revision: dbff17325b7a5f505c90b9cf88ed0b028acc0a3b.
Central acceptance boxes remain unchecked. No final PR, migration installation,
legal effect enablement or rendered-flow acceptance is claimed.

## Worker candidate retention

Every candidate changed by a wave-3 worker has the same Git blob as its source commit.

| Section | Candidate | Current SHA-256 |
| --- | --- | --- |
| 06 | 20261108-native-disputes.sql | 08d221b5b1b6424859fe6b25dc38484da8df322ff688b7667edf81e15222e218 |
| 07 | 20261108-native-legal-lifecycle.sql | 4867784f47a4a0dfcdccd73e787067795235769f8c3ec42e7a4c9cda67cf4e45 |
| 07 | 20261108-native-preparation-finalization.sql | 18f6c0843cdd388ee6fc048ebd6eb6d998fa642310a080e31262b72a6e887896 |
| 08 | 20261108-native-artifacts.sql | d937598ff292d5463b8bdd5d71440d1aca03bdc09abdb64537835e156bc6a8e9 |
| 16 | 20261108-native-commit-fences.sql | 5e9eb6817cf64304640255df23b86d82b5ef85ba1cd336823c2b20cf8d0bcb52 |

## Remaining integration admission

- The shared action/schema exports and permission maps are registered, but the core
  invoice/credit issue parser still uses the old full-commit schemas. It does not yet
  accept the strict owner-07 finalize command. The writers still refuse new effects.
- Prepare writers must persist the one immutable document, evidence, original-source
  pins and legal preparation in one numbered kernel transaction. Issue finalization
  must append to that same document and number.
- Parent SQL still needs complete prepare/finalize/legal/dispute action, event and
  receipt dispatch, finalization-based capacity, and exact historical-prefix guards.
  The parent candidate currently contains scoped unique keys, the K01 evidence
  guard and verified FK/index naming alignment. It is not a complete migration installation protocol.
- Financial readers and schedules must join the finalization event, reserve prepared
  credit correction capacity separately, and withhold unknown transmission coverage.
  Generic current readers must not count prepared or legacy-unassessed documents as
  complete issued principal. No such new preparation writes are enabled here.
- Real source-policy mutation fences and retained byte custody are still required
  by finalization. Existing source reads and local locks do not manufacture those
  external contracts. Missing trusted adapters continue to refuse.
- Artifact output exclusions in generic attachment access/relink/publication, real
  authenticated artifact bindings and retained-source storage for attached settlement/
  refund observations remain required.
- Agent startup injection/catalog/locales, exact precommit/postcommit effect-source
  handoff and retained-card routing remain incomplete. Mutation tools remain absent.
- CI requires a dedicated serialized migrated Finance database; renaming the ordinary
  concurrent API database would not isolate installation-wide transitions. Canonical
  migrations need explicit atomicity and real clean/retained/failure deployment proof.
- The integrated source graph, SQL execution/drift, setup, commit-fence, access and
  policy gates have passed as recorded in native-wave3-verification.md. Broader
  financial/lifecycle/disclosure/artifact database checks, real authenticated browser
  flows, PDF inspection and independent review remain before central acceptance and
  PR. The user waived screenshots for this run.
