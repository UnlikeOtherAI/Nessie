# Members start their own chats

What [agent ownership → Members may start a chat](../../standards/agent-ownership.md#members-may-start-a-chat),
[member agent rules → Agents a member may use](../../standards/member-agent-rules.md#agents-a-member-may-use)
and [agent templates → The package](../../standards/agent-templates.md#the-package)
promise, checked. From the repository root, with `DATABASE_URL` exported for a
migrated database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-member-chat --concurrency=1 \
  --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin
pnpm lint:translations
```

- `@nessie/api` `member-chat-db.test.ts` (Postgres, through the real
  conversation, agent-update and supervision routes): the column is off for
  an agent made without it; a member opens their own one-to-one conversation
  with an agent carrying the fact, and the same one again; the private and
  system-agent route suites still pass beside it.
- `@nessie/team-admin`: every family recruit declares the fact and no work
  definition does; a sub-agent package refuses it; a published package's
  hire gives it to the lead and never to an agent below it; Basil is hired
  with it and the Sales Director without it.
- `@nessie/worker` `test/db/member-chat-run.test.ts` (Postgres, mock model): a
  supervised member's own chat is admitted as supervised, stopped outside
  their hours with the away line, and silent for a helper not on their list.
- `@nessie/admin`: the address book offers a member an agent carrying the
  fact on its own; a family's New chat offers a child the helpers they may
  use and treats every helper as one to one for anybody but a parent.

## Each guard, removed

Each mutation was made once, the named test failed, and it was restored.

| Guard removed | Fails |
| --- | --- |
| `membersMayStartChat: true` in `memberChatAgentWhere` | the fact; the list and the route agree |
| the one-to-one refusal in `resolveMemberChatConversation` | one to one |
| the team clause in `memberChatAgentWhere` | the team |
| `refuseAgentsNotAllowedForMember` in the route | a supervised member … on their list |
| the allowed-list narrowing in `buildAgentEntitlementWhere` | the same, and the list and the route agree |
| `startsMemberChat` in `isDmAddressableAgent` | the column; a supervised member; the list and the route agree |
| both `assertAgentFieldAuthority` calls on the update path | only someone who may edit the agent changes the fact |
| the lead's `membersMayStartChat` in `install.ts` | a family helper is hired with … (team-admin) |
| the hours check in `admitMemberRules` | outside their hours … (worker) |
| the allowed check in `admitMemberRules` | a helper that is not on their list … (worker) |
| the column default set to `true` in the database | the column is off for an agent made without it |

## The journey

Local only, headless, on a **fresh** migrated database, with this worktree's
ports:

```sh
FAMILY_MEMBER_CHAT_EVIDENCE_DIR=C:\BuildArtifacts\nessie\fam-talk\journey \
  pnpm --filter @nessie/admin test:e2e:family-member-chat
```

At 1280 and 390 px, in English and Czech: Tom, a child a parent allowed
Digit and not Lingo, starts a chat with Digit from New chat and from Home,
sees the supervision notice, and is never offered Lingo (the server refuses
it, and refuses Digit with another person); Jo, another grown-up, starts a
chat with Lingo from its card on Helpers. Then the same team as a work team:
an admin turns "Members may start a chat" on for one agent on its Access tab,
saved when pressed and still on after a reload, and Jo, an ordinary member,
starts a conversation with it from New message, while the agent whose switch
is off is neither offered nor accepted. 21 checks.
