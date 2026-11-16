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

Prepare messages with `clients_message_prepare`: one entry per person, with
`to`, `body`, and the `reason`, `findings` and `evidence` that justify it, so
the sender sees why this person gets this message. One call takes up to 25.
Nothing is sent. A person reads them in the Outbox and sends or schedules
each one. Revise with `clients_message_revise`; check what happened with
`clients_outbox_read`.

`clients_batch_propose` sends one message to many, but with purpose
`marketing` it reaches only people whose consent is confirmed. It suits
people who already know the business, not strangers.

Start with twenty to fifty messages. Read the replies before you prepare
more.

## Calls and visits

You cannot place a call. Prepare a call sheet for the person: who, the
number, the reason, three lines to say, the likely objections and honest
answers. Record the follow-up with `clients_tasks` when you hold it.

## After the first message

Decide the sequence before the first send: how many follow-ups, how far
apart, what new thing each one adds, and when you stop. A follow-up that only
repeats the first message is noise. Agree who answers replies and how fast;
a reply left for two days is a lost prospect.

## Learn from it

For each batch record in the test log: sent, delivered, replied, positive,
next step taken, split by channel and wording. Twenty messages prove little;
say that, and say what you will try next.
