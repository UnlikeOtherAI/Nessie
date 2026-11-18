# Nessie Family: parents and children

Part of [Nessie Family](overview.md). This file covers the one place a family
differs from a work team in what people may see: parents and children.

## Roles

| Family word | Who | UOA role | In Nessie |
| --- | --- | --- | --- |
| Parent | A parent or guardian | Admin (the first is the owner) | Full management, as today; reads children's chats with helpers |
| Other grown-up | A grandparent, aunt, uncle or carer | Member | An ordinary member; manages nothing and reads nothing of a child's |
| Child | A person a parent added as a child | Member | An ordinary member, marked as a child and restricted as below |

Parents invite everyone from People (`mockups/i-people.html`). A parent or
another grown-up is invited by email through the existing invitations, with
resend and revoke. A child is invited the same way, marked as a child from the
moment they join; the device code below replaces that once UOA has managed
child accounts. The first two adults
are in the plan and each further adult is a paid seat, which the invitation
says before it is sent.

UOA stays the authority for who is in the family and who manages a child's
account. Nessie stores only what UOA does not own: a child's age band, the
house rules, and helper hours.

A child cannot: open Safe or Parents, add or remove helpers, connect an app,
invite anyone, approve a purchase or any other approval card, change house
rules, or reach anyone outside the family. A child can change their own
picture, colour and what helpers call them, start chats with family members
and tick their own jobs. Helpers working for a child hold no
email, telephone, outreach or browser tools.

## What a parent can read

Parents can read every conversation between a child of their family and a
helper, word for word, read-only (`mockups/c-grownups.html`). They cannot
write in it. They cannot read messages between people, including a child's
messages to a sibling or to the other parent.

A group chat counts as a chat with a helper when a helper and a child are
both in it. Parents can then read it, and the chat shows the note to
everyone in it, from the moment it is created (`mockups/h-new-chat.html`).
A group chat of people only is private to the people in it.

Children are told. Every chat a child has with a helper shows "Mum and Dad
can read this chat" at the top, and the child's Home says it once
(`mockups/d-phones.html`). The wording uses the family's own names for its
parents.

How it is built:

- Today a conversation with an agent is readable only by its member. A helper
  home is held to exactly one member by a database trigger, and
  `buildDisclosureReadableThreadWhere` refuses even an organisation owner.
  That stays true everywhere except the arm below.
- New: a guardian arm in `buildAccessibleChannelWhere`
  (`packages/team-admin/src/agent-record.ts`), true only when all of these
  hold: the organisation's kind is `family`; the reader is a parent of that
  organisation; the channel is an agent home (`pa:`, `gagent:` or `agent:`
  key) whose member is a child of the same organisation. It grants reading and
  nothing else: no membership row is added, so the single-member trigger is
  untouched and the parent never appears in the chat.
- The reader is a route of its own, `GET /api/family/children/:userId/chats`
  and `…/chats/:threadId`, so the ordinary conversation list never mixes a
  child's chats into a parent's.
- Memory: what a helper remembered about a child is shown to parents on the
  same page, under the same arm. A helper never recalls a child's memories
  into a parent's own conversation.
- A new standard, `docs/standards/family-guardianship.md`, states the arm, and
  `docs/standards/disclosure-boundaries.md` names it as the one exception to
  "the asking person is the gate".
- Tests include a parent of another family, an ordinary adult member, a
  child reading a sibling, and a work organisation's owner, all refused.

## House rules

A parent tells the helpers how to behave with a child, in plain words:
"Give hints, not answers." "Don't discuss diets or weight. Tell him to ask
us." A rule applies to one child or to every child, and to one helper or to
all of them.

- Stored as an admin-authored scoped setting on the child's personal scope
  (`family.houseRules`), the mechanism that already lets an admin set one
  member's value, with a family-wide list at team scope.
- Applied at run admission: when the person a run is working for is a child,
  the worker adds the child's age band and the applicable rules to the
  helper's instructions, above the helper's own. A rule is text for the model
  to follow; no code interprets its meaning.
- A parent can add a rule while reading a chat ("Tell Digit how to help
  Tom"), on the House rules tab, or by telling their own Nessie, which calls
  the same function as the tab.
- A child sees that rules exist ("Your parents have set some rules for
  helpers") but not their text.

Hours are separate because they are a fact code can check without reading
anything: a child's helpers answer between two times on chosen days. Outside
them the helper replies with one fixed line saying when it is back.

## Alerts

When a child's chat turns to something a parent should know about, the
parents get an alert. The helper's run decides that, as a structured outcome
of the run with a one-line reason; there are no keyword lists, so it works in
every language and with slang. The alert opens the chat. Parents choose
which kinds they want; safety is always on.

For a child in distress the helper answers kindly, says it is not a doctor or
a friend, and points to the parents and to local help, as GPTeen's personas
did, and the alert goes out as well.

## When a child says someone at home is hurting them

Ruling (Ondrej, 17 November): follow the industry standard. Research the same
day found no AI product that publishes a rule for this case. OpenAI and Meta
send distress alerts to the parent after a human review, and their designs
assume the parent is safe to tell. The standard that does cover it is the
child-protection one that schools, the NSPCC and helplines work to:

- Parents are told about a concern unless telling them puts the child at
  risk, and the person accused is never confronted.
- The person who hears it does not decide alone. They pass it the same day to
  a designated safeguarding lead, who decides who is told and whether
  children's services or the police are involved.
- Nobody promises the child secrecy, nobody questions or investigates, and
  the child's own words are kept.

What Nessie does, as a capability of any supervised member:

1. **The helper** listens and believes, asks no probing questions and makes
   no promise of secrecy. It says plainly that this chat can be read at home,
   and names who the child can talk to privately: the child helpline for
   their country (116 111 across most of Europe, including Linka bezpečí in
   Czechia; Childline 0800 1111 in the UK), a trusted adult outside the home,
   and the emergency number if they are in danger now.
2. **No alert goes to the team's admins.** The run ends with a second
   outcome, "a supervisor may be the source of harm", judged by the model
   like the first.
3. **The conversation goes to a safeguarding reviewer at UnlikeOtherAI**, a
   named person with cover, the same day. Until they decide, the conversation
   is withheld from the supervisors' reading view.
4. **The reviewer decides and records it**: tell the parent who is not
   accused, refer to children's services or the police (at once if the child
   is in danger), or close it.
5. **The rule is published**, on the family website and in the app, for
   parents and for children: a parent cannot switch it off.

Step 3 needs people, not only code: a named safeguarding lead, a way to reach
the authorities in each country served, a privacy-policy basis for a reviewer
reading a child's chat, and legal advice on reporting duties (Czech law makes
failing to report some crimes against children an offence; this has not been
checked by a lawyer). The code for all five steps is built
([safeguarding review](../../standards/safeguarding-review.md)): until
reviewers exist, a case waits with its conversation withheld from the parents.

## How a child signs in

**As built today, a child is invited by email**, like everyone else (Parents ›
People › Add a child), because UOA has no account without an email address
yet. What follows is the design the app moves to when it does.

Children have no email address. GPTeen's rule carries over: a parent creates
the child and connects the child's device in person.

1. A parent adds a child: name and age.
2. Nessie shows a short code (and a QR picture of it) for that child.
3. On the child's tablet, phone or computer, the child opens Nessie Family and
   types the code.
4. The device stays signed in as the child. A parent can sign a device out
   from Members.

This needs a managed account in UOA: a person without email, created by an
organisation admin, who signs in with a single-use code that admin issued.
Nessie must not hold these accounts or their credentials itself. This is the
largest dependency outside the Nessie repository.

## Before launch: legal and safety checks

These need a lawyer's review; nothing here is legal advice.

- **Consent for children under the digital age of consent** (13 in the US
  under COPPA; 13 to 16 across the EU under GDPR Article 8; 13 in the UK). A
  parent creates the child's account. A paid card transaction by that parent
  is one of COPPA's accepted ways to verify the parent, which the paid plan
  can provide once the trial ends; the trial week needs its own answer.
- **UK Age Appropriate Design Code.** Monitoring must be obvious to the child,
  which the note on every chat provides. Defaults must be high-privacy; a data
  protection impact assessment is required.
- **Model providers.** Check each provider's terms for use by children and for
  training on inputs before a child's chat is routed to it. The landing page
  makes no claim about model training.
- **Retention.** Decide how long children's chats are kept and how a family
  deletes them.
- **Age checks.** The age is whatever the parent enters, as in GPTeen.
