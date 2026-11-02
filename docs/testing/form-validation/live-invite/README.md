# Organisation People invitation: active UOA team

These are headless Chrome captures of the real People roster and invitation dialog at
1280px desktop and 390px phone widths. The fixture uses a UOA session whose active
team is Design while its local session team ID differs. The organisation roster
passes no explicit team to the dialog, matching the live `/admin/people` path.

The `*-invite-before.png` captures use base revision `317b8816ef7797e34fc478055db73f7f004873fd`.
The `*-invite-after.png`, `*-empty-after.png`, and `*-sent-after.png` captures use
`9ae0d2771c`. Before, the dialog omits the team name and disables Send invitation.
That makes empty-submit and sent states unreachable. After, empty submit shows the
field error and makes no request; a valid fixture address is sent to the active
UOA team and appears in Pending invitations. No real invitation was sent.

Run `pnpm --filter @nessie/admin test:e2e:invite-current-team` against the worktree's
admin Vite server. `NESSIE_INVITE_EVIDENCE` selects the output directory. Set
`INVITE_EXPECT_MISSING_TEAM=1` only when capturing the known base failure.
