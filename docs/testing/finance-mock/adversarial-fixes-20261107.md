# Finance adversarial fixes

The independent Sol audit found four behavioral gaps despite exact source-data
parity. All four are corrected in the follow-up implementation:

- The shared menu compiles every authored destination map. Retail and view-only
  contexts survive returning to the phone Finance root and resetting sample
  edits. A real selected-team change still retires all mock state.
- Header extraction recursively applies visibility and bindings. Only the
  applicable Back is passed to the shared screen bar as its explicit flow
  action, including nested receipt alternatives and assistant actor contexts.
- Local form state has saved checkpoints. Discard restores that form's last
  saved values; Clear resets its filters without erasing unrelated edits.
  These are browser-memory changes, with no new backend or financial operations.
- Switch team and Finance menu, including the synthetic review-map doorway,
  use translated semantic control identities in all seven catalogs. Approved
  English financial screen copy stays as authored.

On Maxis / Windows, headless Chrome exercised revision
`292ec2dded0469b9edb36c0e1b868bd8a8c31fd7` on isolated ports 6490/6491.
The expanded adversarial replay passed all 27 expectations. Independent source
comparison covered 1,094 layouts and 24,992 nodes, with zero generated-content
or image mismatches. The replay now verifies actual Back destinations and a
saved-edit/discard cycle as well as the original four defect reproductions.

Artifacts are preserved outside the worktree at
`D:\BuildArtifacts\nessie\finance-adversarial-fixes-20261107\sol-replay`.
The original failing captures are at
`D:\BuildArtifacts\nessie\finance-adversarial-sol-20261107\durable-replay`.
Shell authentication is stubbed; no live SSO, native installation or database
coverage is claimed. Review findings are preserved in
[the independent audit](adversarial-sol-20261107.md); that document describes the
reviewed base and deliberately records its failures.
