# Family Parents

The Parents section of a family (`admin/src/family/parents`) and the
capabilities of every team it needed: inviting somebody as a supervised member,
holding a supervised member's newest messages until they are judged, the
member's guidance in the judgement, dropping a case's memories, the reviewers'
exclusion by the sign-in service, files and memory-service records in the
supervisors' read ([member supervision](../../standards/member-supervision.md),
[safeguarding review](../../standards/safeguarding-review.md)). Run from the
repository root with a migrated database:

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export TZ=UTC TSX_DISABLE_CACHE=1
pnpm exec turbo run test:family-parents --filter=@nessie/api --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:family-rules test:member-supervision --filter=@nessie/api --filter=@nessie/worker --concurrency=1
```

- `@nessie/api` `supervised-invitation.test.ts`: a supervised invitation is
  refused for a non-admin (`403`) and for an admin or owner role (`400`)
  before anything reaches UnlikeOtherAI; an ordinary invitation sends nothing
  of supervision; sending keeps one marker by UOA's invitation id and no email
  or name; an address UOA lets in without an invitation is refused (`409`);
  somebody else joining is not marked and a finished invitation's marker is
  dropped; the invited child is supervised on entry by the People switch's
  writer, audited `member.supervision.marked` with `invitationId`, exactly
  once; the acceptance route's application and the entry check do not mark
  twice.
- `@nessie/api` `family-parents-supervision-db.test.ts`: a child's newest
  message is held while its run works and inside the grace, then readable once
  judged; one no run answers is released after the grace; a readable message's
  file is listed and served to the parent, a people-only room's file through a
  readable conversation is `404`, an ordinary member is `403`; the memory
  service is asked only for shared records of the readable rooms and a
  thought's copy is left out; thoughts of a conversation are dropped when it
  becomes a case and others stay; a reviewer who is in the family only in the
  sign-in service does not see its cases, and an unreadable directory refuses.
- `@nessie/worker`: the pinned guidance reaches the reviewer word for word
  (`supervisorGuidance`), in the digest; the run's review input carries it.
- The existing supervision, rules and outcomes gates
  ([supervision](family-supervision.md), [rules](family-rules.md),
  [outcomes](family-outcomes.md)) still pass: the People switch now calls the
  shared writer, and the reader, the Supervision panel and the alert kinds
  speak family words in a family.

Local only, never in CI:

```sh
export FAMILY_PARENTS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
NESSIE_API_PORT=… NESSIE_ADMIN_PORT=… pnpm --filter @nessie/admin test:e2e:family-parents
```

At 1280 and 390 px, in English and then Czech: Parents shows Tom's card with
his newest chat; the parent opens Tom, reads his chat with Digit at its own
address, adds a house rule from it (saved for Tom and Digit), opens House
rules, Helpers and hours (limits Tom to Digit and turns hours on, both read
back from the API), Child and alerts; People lists parents, grown-ups and
children, invites a grown-up as a parent (the request asks for `admin`, the
seat notice shows first) and adds a child (the request carries
`supervision.ageBand`); the plan opens. Another grown-up and the child are
refused by every server route behind it (`403`) and sent away from
`/family/parents`; the child's New chat offers Digit and not Lingo; the
Calendar's For offers Tom. This install has no sign-in provider, so the
team's roster as UOA answers it and its invitations are controlled responses
built from the real local roster; the server's invitation path is the API
test above.

## Each guard fails when it is removed

Recorded on Maxis, 18 November 2026, by removing each guard in the source and
rerunning its test file (every one failed; restored after):

| Guard removed | Failing test |
| --- | --- |
| `heldFrom` in the supervised messages read | held: what the child just said waits… |
| the thread in the attachment's message check | files: served to the supervisors under the same arm… |
| the thought-copy filter on memory-service records | memories: the memory service is asked… |
| the provider organisations in the reviewer's exclusion | reviewers: one in the family only in the sign-in service… |
| the admin check on a supervised invitation | a supervised invitation is a team admin's… |
| the admin-role check on a supervised invitation | a supervised invitation is a team admin's… |
