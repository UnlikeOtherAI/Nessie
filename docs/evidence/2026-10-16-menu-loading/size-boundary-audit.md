# Menu diff size-boundary audit

Compared baseline `95fa0a386` with staged integration `a41e508e9` before D.
This is a rule classification, not a new exemption or responsibility refactor.

`eslint.config.js:639` documents the existing ratchet. Its `files` at line672
cover TypeScript/TSX and the lint policy itself. Lines674–681 explicitly exclude
test/spec paths. Line708 enforces max500 with `skipBlankLines: true` and
`skipComments: true`. MJS fixtures are not in this max-lines selector; their
other lint rules still apply. `docs/standards/route-size-boundaries.md:10` also
states the 500 **code** line definition. No allowlist entry or limit changed.

| File | Baseline physical | Staged physical | Baseline code | Staged code | Rule classification |
| --- | ---: | ---: | ---: | ---: | --- |
| admin/e2e/sidebar-menus/fixtures.mjs | 530 | 532 | 439 | 441 | MJS outside max-lines selector |
| DocumentsFinder.tsx | 585 | 588 | 490 | 494 | Enforced, below500 |
| FinderFolderColumn.tsx | 530 | 530 | 456 | 456 | Enforced, below500 |
| api/test/agent-conversations-postgres.test.ts | 1886 | 1930 | 1592 | 1635 | Explicit test exclusion |
| api/test/knowledge-base-routes.test.ts | 750 | 828 | 673 | 747 | Explicit test exclusion |
| api/test/knowledge-shares.test.ts | 498 | 508 | 427 | 437 | Explicit test exclusion; below500 code anyway |

The two Finder files live under
`admin/src/components/features/knowledge/finder/`. The routes test includes the
new real-handler invalid-output500 versus malformed-input400 regression.
Shares gained ten lines for shared-subtree summaries and stranger/whole-space
denial; it crossed500 physical lines, not the enforced code-line boundary.

Method: physical lines from `git show` and the current file, code counts from
the actual ESLint `max-lines` implementation with its existing blank/comment
options. A read-only invocation temporarily set max0 in memory only to report
the measured count, including excluded tests for comparison. Repository config
was never edited. Ordinary scoped ESLint on all six files passed exit0.

No new production file exceeds the cap and no ratchet exception was added.
Splitting only to remove comments/blank lines or a deliberately excluded test
would misstate the rule and add unrelated churn, so no such refactor was made.
Future growth in DocumentsFinder must respect its remaining six code lines or
split along a real Finder responsibility boundary.
