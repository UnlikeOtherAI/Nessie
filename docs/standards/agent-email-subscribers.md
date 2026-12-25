# An agent's emails to the people who asked for them

An agent can email a designed email to the people of its team who switched its
emails on for themselves. It is how a family's Atlas sends its holiday
bargains, and any agent a team lets send them can do the same. This file is the
standard; [agent email](agent-email.md) is the mailbox it sends from, and
[newsletters](newsletter.md) the designs and renderer it reuses.

It is the one exception to "every agent email needs a person's Send": these
emails go to members of the agent's own team who asked for them, and only
while everything the run read is something each of them may read in the team.

## Who may send, and who receives

- **The agent needs a grant.** `email_subscribers_send` is an explicit-grant,
  shared-agent-only builtin in the `agent-mailbox` category. A team owner or
  admin grants it like any explicit-grant tool; a recruit that declares the
  `email_subscribers` access ([Nessie recruits](nessie-recruits.md#access))
  gets it with that access. Granting the access through
  `PUT /api/v1/agents/recruits/agents/:agentId/access/email_subscribers` (or the hire)
  first turns the agent's own mailbox on to receive and send, as the person
  granting it (`turnAgentMailboxSendingOn`, `api/src/services/agent-mailbox-consent.ts`),
  with the same consent origin the Access tab's switches write. Without email
  on the server the access is refused with `409 RECRUIT_ACCESS_UNAVAILABLE`
  and nothing changes. Taking the access away removes the tool and leaves the
  mailbox's own switches as they are; with sending still on, the agent can only
  write emails for a person's Send (`email_send`).
- **Each person switches it for themselves.** `agent_email_subscriptions` holds
  one row per agent and person: who, in which team, since when. Nothing else,
  and never an address. `GET|PUT /api/v1/comms/agents/:agentId/email-subscription`
  (`api/src/routes/agent-email-subscription.ts`) reads and sets the reader's own
  row, for an agent of the selected team they can open
  (`isAgentAccessibleToActor`). Turning it on needs an agent that may send
  (`unavailable` is null): the server has email and the agent holds the grant;
  otherwise `409 AGENT_EMAIL_UNAVAILABLE`. Turning it off always works. Each
  change is an `agent.email_subscription.updated` audit entry.
- **Recipients are read live at each send.** `resolveSubscriberRecipients`
  walks the team's roster through `walkMailboxTeamRoster`
  (`worker/src/control/agent-email/team-roster.ts`), the same live UOA roster
  read, as the person who turned the mailbox on, that screens inbound senders.
  A subscriber who has left the team, or has no address there, gets nothing.
  The agent never names a recipient and cannot add one.

## When a person reviews it

`subscriberEmailRestrictions` (`worker/src/run/execute/subscriber-email-gate.ts`)
measures what the run read against the recipients themselves. Implied, for
every recipient: the agent (its own documents enter every run), its team and
organisation (every recipient is a member), and the room the run works in when
every recipient can read it (a team-public room, or one each is a member of).
The room counts as read whether or not the sink recorded it, because its
history is in the run's context. Anything else the run read (a person's own
material, another room, mail, a closed project) is a restriction. The email's
pictures are read before the gate decides (`admitSendBodyMedia`, as
`email_send`'s are), so a person's own picture in a block is a restriction
too; a picture saved from a public address (`web_picture_save`) is not
([travel search](travel-search.md)).

- **No restriction**: the structural gate (`buildSubscriberEmailApprovalHook`,
  beside `email_send`'s in the loop's `composeStructuralGates`) lets the call
  through, and the email goes without a Send.
- **A restriction**: the gate escalates, with the scopes on the card, to the
  agent's steward (`resolveEmailApprover`), as `email_send` does. The card
  in the run's conversation shows the email whole, as the reviewer would get
  it, with Send and Cancel: `GET /api/v1/comms/agent-email/approvals/:approvalId/subscriber-email`
  (`api/src/routes/agent-email-subscriber-preview.ts`) draws it from the frozen
  call, checked against the approval's argument hash, with the send's own
  builder, only for the pinned reviewer in the approval's team; a picture the
  reviewer may not read is left out of the preview. The scopes behind the review stay on the approval and are not listed as ids. The run's notice reads as `email_send`'s does ("The email is ready for review"), in the conversation and in the family's chat list. The approved continuation
  re-runs the call; the handler accepts it only with that consumed approval
  (`approvedCall`) and records its id on every copy.

So Atlas's weekly report scheduled in the family chat goes straight out; the
same report started in one parent's private chat with Atlas waits for that
parent's Send before it reaches the other.

## The email

The model writes the newsletter builder's blocks, as `email_set` takes them
(it may start from a design's blocks, `newsletter_design_read`). The handler
(`worker/src/run/pa-tools/subscriber-email.ts`) builds and draws it with
`packages/team-admin/src/agent-email-subscriber-content.ts`, which the review
preview uses too, and publishes its pictures with `subscriber-email-content.ts`:

1. Builds the builder's document with `runNewsletterDesignerCall('email_set')`
   on an empty email and reduces it with `prepareNewsletterContent`, as a
   stored campaign is. A refusal begins "Not sent:" and says why.
2. Publishes its pictures through the email-media pipeline every agent email
   uses: a block's `pictureId` is a file the run may read (for example one
   `web_picture_save` stored), published as a rendition and shown from its
   public address (the public asset URL or the API mirror). Never inline: a
   design may draw a picture as a background, which mail apps do not take as
   an inline part. A picture the run cannot read stops the send before
   anything is queued.
3. Renders each recipient's copy with `renderNewsletterHtml` and
   `renderNewsletterText`: nothing counted (no pixel, links as written), and
   the `subscriberFooter` in the recipient's own app language
   (`NEWSLETTER_SUBSCRIBER_FOOTER_WORDS`): why they get it and one link to
   where they switch it off, the family's Helpers page or the agent's page.

## Sending

Each recipient gets their own copy through `queueOutboundEmail`, from the
agent's address, with the mailbox's ordinary checks (on, allowed to send,
its enabling person's authority, suppression, 30 an hour). The copy's
`sendContext.subscriberEmail` binding names the send, the subscription, the
person and any approval. At the provider boundary `assertExternalReplyDelivery`
hands such a copy to `assertSubscriberEmailDelivery`
(`worker/src/control/agent-email/subscriber-delivery.ts`): the person still
has the switch on, is still an active member of the team at that same address
in the live roster (`resolveSubscriberRecipients`, read again), the copy goes
to them alone, a run of this agent wrote it, and an approved send still has its
consumed approval. Anything else cancels the copy; a roster that cannot be read
right now defers it. A send's id is derived from its tool call, so a replay queues
nothing new; at most `AGENT_SUBSCRIBER_EMAILS_PER_DAY` (3) sends per agent in
24 hours, counted again for each copy inside the queue's transaction, which
holds the agent's mailbox row, so two runs in different threads cannot both
take the last one.

## Where a person meets it

- **Family**: each helper's card on Helpers shows "Email me {name}'s finds"
  for the reader (`HelperEmails.tsx`), when the helper may send or the reader
  still has it on. Atlas's "Add Atlas?" question lists the access in family
  words, and its card's "What Atlas may do" has the switch for a parent.
- **Work**: the agent's Access tab, Email section, "Email me what it sends"
  (`AgentEmailSubscriptionRow.tsx`), for anyone who can open the agent.
- **The email itself** links back to that switch.

## Verification

- `pnpm --filter @nessie/worker exec node --test --import tsx test/subscriber-email.test.ts test/atlas-travel-tools.test.ts`:
  the gate's implied scopes and the room rule, the email builder and its
  footer, and the delivery check.
- `api/test/agent-email-subscription-db.test.ts` (with `DATABASE_URL`): the
  switch, the grant, and the review preview for the reviewer alone.
- `worker/test/db/web-picture-read.test.ts` (with `DATABASE_URL`): a picture
  saved from the web records no source; a person's own upload records theirs.
- `pnpm --filter @nessie/schemas test`: the subscriber footer in every language.
- The family helpers gates ([family helpers](../testing/focused-gates/family-helpers.md)).
- Live delivery needs SES production access; while the account is sandboxed
  only verified identities receive ([Agent email (Amazon SES)](../deployment/configuration.md#agent-email-amazon-ses)).
