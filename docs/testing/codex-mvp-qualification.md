# Codex MVP qualification

## 12 November 2026

On Maxis/Windows 11, an isolated PostgreSQL 17 database, the actual Nessie
API/worker, Vite admin, paired Computer and installed, signed-in Codex
`0.167.0-alpha.3.2` exercised both supported entry points. No provider response
was mocked. The Computer candidate used the tree now committed as `b56c1308ccfa`;
the first successful browser journey used server tree `70313cb11244`.
A fresh session on integrated server tree `88955d7ff162` also opened without
the first-inventory race and passed follow-up, interrupt, recovery and Close.
The fixture checks also passed New session and its recovery paths at 1280 and
390 pixels, including the current main branch’s empty-Computer setup doorway.

- The Personal Assistant used its explicitly selected local Codex host and
  funding binding. Sending a prompt through its chat returned exactly
  `NESSIE_CHAT_OK`; persisted inference attempts completed with first-frame and
  terminal timestamps and no failure.
- Dev → Computer → New session created a Codex session in the reviewed
  `verification` folder. Its first reply was `NESSIE_SESSION_OK`, and a
  follow-up recalled the supplied word `marigold`. Interrupting a long reply
  then sending a new prompt produced `NESSIE_RECOVERED`. Close returned to Dev;
  the Computer recorded the session closed with no agent process retained.
- That original session initially remained invisible because one unrelated
  native session title exceeded the wire limit after path redaction. Bounding
  projected titles recovered the same session without changing its state.
- The real Windows native helper completed the signed launch-consumption
  handshake after pipe reads were made demand-driven. Speculative reads on a
  duplicated synchronous handle had prevented the consume challenge write.

The final scoped server lint/typecheck/build batch passed 138 tasks, and
translation validation passed. The final 50-task database/contract batch passed
663 tests with no skips,
including startup, replay, native effect transport, private assignments, owner
confirmation and declaration boundaries. Markdown structure, migration immutability and
release-note gates passed on dictator. A later CI preparation race was fixed by
ordering T3 source typecheck after its build in both Turbo graphs. A cold source
archive check at public tree `115312f` passed all four tasks with concurrency two;
the runtime code exercised above is unchanged by that build-only correction.

The direct installed-Codex driver check also passed four turns, context resume,
early interrupt, recovery and close. Windows native tests passed 79 unit and
five process cases; macOS native tests passed 76. The public full suite earlier
passed 1,691 cases with 46 platform skips; affected lint/typecheck/build and
focused projection/session checks were rerun after changes. Server authority,
assignment and confirmation suites use the migrated database, including the
future-owner migration; they do not adopt legacy session history.

Evidence is retained outside the worktree under
`C:\Users\ondre\.local\state\nessie-verification\pr1670-20261112`.
The browser checks used source/debug candidates, not a signed installed Nessie
Computer release. Protected T3 activation, Claude, history/fork and production
rollout are outside this proof. Screenshots were waived for this MVP.
