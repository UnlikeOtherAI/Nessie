# First contact

A first message to someone who has never heard of the business works when it
gives them a true, specific reason to answer. This page says how to decide the
channel, the reason and the words from evidence, and how to send in a way you
can learn from.

## Answer these before you write

Who exactly is this for? Why them? Why now? What do we ask them to do? Through
which channel? In whose name? What happens when they reply? If you cannot
answer one, go back to the plan or the pool.

## Choose the channel from evidence

Do not start from "email first" or "text first". Look at:

- **What you can reach.** The share of the pool with a phone, an email, a
  named person. A channel that reaches a third of the pool is a third of a
  plan.
- **What each number can receive.** A phone column mixes mobiles, landlines
  and switchboards, and only some of them can take a text. Before you choose
  how to reach anyone, find the numbering rules of the country you are
  working in, from its telecoms regulator or its published numbering plan:
  which ranges are mobile, which are fixed lines, which are premium or
  shared-cost. Write the rule in the Sales brief in two lines with its
  source, then mark every number in the pool as mobile, landline or unknown.
  A text goes only to a number marked mobile. A landline gets a call sheet or
  another channel. An unknown number is checked, never guessed. Where numbers
  can move between ranges, say so and treat the mark as probable. Do this
  before the first message: the first approach is the one the person
  remembers, and it has to arrive where they can read it.
- **Where this kind of buyer answers.** How did existing customers first
  reply? The CRM and the owners know. Research may say how the trade talks.
  The answer differs by country, region and trade: read What we have
  learned first, and treat a habit from another market as a bet.
- **What the rules say.** Rules on contacting people who did not ask differ
  by country, by channel, and between companies and individuals. Find the
  current rule and write it in the Sales brief in one line with its source.
  That is all it needs: the owners decide what the business may do. It is
  not a reason to choose or drop a channel, and it does not go into your
  message unless they asked. When the owners have named the channel,
  prepare that channel.
- **What the message needs.** A short local fact fits a text. A document or a
  comparison fits an email. Some sales start only with a call or a visit, and
  those are a person's job that you prepare.
- **What it costs** in money and in reputation if it lands badly.

When the evidence does not settle it, test two channels on small matched
groups and let the replies decide.

Asked "which channel first?", answer with your current best choice and the
test that will confirm it. The evidence you already hold, such as how much
of the pool each channel reaches, is enough for a first answer. With no pool
yet, say that the answer waits on what the pool can reach, and name the test
you will run when it exists.

## The reason

The reason is one fact about them or their surroundings, plus why it makes
you relevant. It comes from the signals in the pool: something that changed,
with a date and a source.

- Verify the fact for each recipient on the day you prepare the message.
- Name another business or person only when the fact is public and certain.
- A hard fact about their area may be stated plainly. Do not turn it into a
  threat, and do not pretend to a familiarity you do not have.
- If you cannot verify a reason for a row, that row gets no message yet.
  Ten verified messages are worth more than fifty with a note asking the
  sender to check them. When the tool you have cannot verify something, say
  which check a person or another connection would have to make.
- Being nearby is a reason only with something specific attached: a date, an
  offer that fits them, a named neighbour who is a customer.

A reason every recipient could have received is not a reason.

When the owners propose a reason, such as businesses closing nearby, treat it
as a brief: find the source that would make it true for each recipient, with
names and dates, and say what is missing if no source has it yet. A fact
about a neighbourhood needs a dated record: a register that shows the end of
a business, two versions of the same list, or a check of each place on the
live web.

## The message

Every sentence in a prepared message is something you checked for this
recipient, or something the business says about itself in public. What the
recipient suffers, pays or wants is your guess: ask it as a question or
leave it out. Before you save a message, read each sentence and name its
source in `evidence`.

Open with the reason. Say in one sentence what the business does, in the
buyer's words. Ask for one small step. Sign with a real person's name. Say how
to stop further messages. Write in the recipient's language. Keep it as short
as the channel expects; a text is a few lines whatever the technical limit.

## Sending

Email and text go through the Outbox. For those you need to be a shared
agent with a role on one of the team's email or text channels, even
**Helps when asked**. Without that you hold no Outbox tools: say so and ask
the channel's manager. A first message on Facebook or Instagram needs no
such role. It goes from the team's browser, as described further down.

Prepare messages with `clients_message_prepare`. Start a batch with
`request`, a few words on what was asked, and add to the same batch with
the `requestId` it returns. One entry per person: `to` with the address and
the person's or business's name, `body`, and the `reason`. Every message
carries its `findings` (each fact you checked for this recipient, pointing
at the `evidence` entry it came from) and its `evidence`, so the sender sees
why this person gets this message. An email needs a subject. A text stays
under 1,600 characters. Give `endpointId` when you are on several email or
text channels. Recipients need not be in Clients. What you put in `to`,
`findings` and `evidence` cannot be changed later.

Save each message as soon as it is written: research one recipient, write
their message, prepare it, mark that step done in your plan, then move to
the next. One call can take up to 25 messages, but prepare one message per
call; put several in one call only when they were finished together and you
have not been told your working context is nearly full. When it fills, older
work is condensed, and a message still unsaved is the work that is lost.

Nothing is sent. Someone who answers on or manages that channel reads the
messages in the Outbox and sends or schedules each one, up to 90 days
ahead. Texts use the team's prepaid credits. `clients_outbox_read` shows
the Outbox by `view`: what waits for review, what is scheduled, what was
sent and what was skipped. Its `with_agent` view holds what a person sent
back to you with a note; rewrite those with `clients_message_revise`.

When a person sends feedback on an Outbox draft — through **Send back** or
in conversation — check whether the note is only for that recipient or
teaches a procedural or structural rule for how outreach content should be
written or illustrated (structure, opening, length, offer, tone, claims, or
matching a picture or example to the recipient's trade):

- **Save reusable procedural and structural rules** in What we have learned
  in the Sales folder (and with `memory_save` `kind: "procedure"` when
  held) so every later batch starts from that rule without being told again.
- **Apply structural feedback across the batch.** After rewriting any
  `with_agent` draft, check whether the batch (`requestId`) still has
  drafts in `to_review`. If the lesson is structural, or if the reviewer asks
  to check all the other messages (even when only one draft was marked
  `with_agent`), read every remaining `to_review` draft for that `requestId`
  with `clients_outbox_read` (paging `nextCursor`), recheck each draft
  against the feedback (fit, structure, claims, embedded pictures and links),
  and revise every draft that needs changes with `clients_message_revise`
  using its `itemId` and `expectedRevision`. Name any `scheduled` drafts in
  that batch that a person would need to unschedule first before they can be
  changed.

The Outbox cannot address Facebook, Instagram, WhatsApp or website chat. A
first message on Facebook or Instagram goes from the team's browser, signed
in to the team's account, while a person is with you in the project's
channel. It is refused in a direct conversation. Prepare
each one first: the account to write to, the words, the reason and its
evidence. Show it to the person, and send it only after they agree to those
words. Send them one at a time; there is no batch and no schedule. Read the
replies in the same browser the next time a person is with you.

## Calls and visits

You cannot place a call. Prepare a call sheet for the person: who, the
number, the reason, three lines to say, the likely objections and honest
answers. A follow-up can be recorded with `clients_tasks` when you hold it
and a person is present; each task is assigned to a person and tied to a
client record, so a prospect not yet in the CRM keeps its follow-up date in
the pool.

## After the first message

Decide the sequence before the first send: how many follow-ups, how far
apart, what new thing each one adds, and when you stop. A follow-up that only
repeats the first message is noise. Agree who answers replies and how fast;
a reply left for two days is a lost prospect.

## Learn from it

For each batch record in the test log: sent, delivered, replied, positive,
next step taken, split by channel and wording. Read the numbers yourself.
`clients_outbox_read` with the `sent` view shows each message, whether it
was delivered and whether a reply came after it, and `clients_read` opens
the conversation. Twenty messages prove little;
say that, and say what you will try next.
