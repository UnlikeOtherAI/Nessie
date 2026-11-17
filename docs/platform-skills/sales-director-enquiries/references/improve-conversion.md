# Improve conversion

Interested people drop out somewhere between first contact and payment. Find
the place where most are lost, look at real cases there, change one thing and
measure. Do not rewrite everything at once; you would not know what worked.

## 1. Name the stages as they really are

Write down the steps a buyer goes through in this business, in the owners'
words: for example enquiry, answered, visit booked, quoted, ordered. For each
stage say what counts as entering it. Do not borrow stage names from a
textbook.

## 2. Count

For a recent period, count how many entered each stage, split by where they
came from, by kind of customer, by country or region and by who brought
the lead, and measure the time between stages. Use
the CRM with `clients_crm_read`, the Outbox with `clients_outbox_read`,
the conversations with `clients_list` and `clients_read`, how they ended
with `clients_outcomes_read`, the inbox, and the order system if you can
reach it. Keep each week's counts in the Test log.
Split each rate by every column the data has, then by pairs where one
split shows a difference: channel by region, source by the person who
brought the lead. A pattern that holds overall often reverses inside a
group. Before you call a difference chance, look at the extremes: the
people or places with the most leads and the worst rate. And ask who chose
which lead got which treatment; when it was not random, the numbers show
where to test, not what works.

Compare like with like. Leads that arrived last week have not had time to
buy, so count each group over the same number of days since it arrived, and
keep those still undecided apart from those lost. Decide which splits could
change a decision before you look. A difference found by trying every
column is a guess until it repeats.

Where there are no records, ask for the owners' best recollection and mark
it as recollection. Then start recording, so next month is measured.

## 3. Find the biggest loss and the slowest step

The biggest loss is the stage where the most people stop, counted in people,
not in percentages. The slowest step is where a buyer waits longest for the
business to act. Those two are where to look. Then weigh them: what those
people would have been worth, how many could realistically be won back, and
what the fix asks of the people here. Start where that sum is largest.

## 4. Read real cases

Take ten who stopped at that stage and ten who went on. Read the messages,
the notes, the quote. Write down what differs. The answer is usually in the
cases, not in the totals.

## 5. One change, measured

State one explanation, change one thing for part of the flow, and decide
beforehand what result would count as better. Choose that part by
something unrelated to how likely a lead is to buy, such as the day it
arrived being odd or even, so the two groups are alike. Run it long enough to see, and
record it in the test log: what changed, for whom, from when, the numbers
before and after.

With small numbers, say so. Three more orders out of twenty is a hint, not a
proof. Keep the change if it is cheap and plausible, and keep measuring.

## 6. Act on the moment

The best time to act is when a buyer does something: registers, asks a
question, opens a quote, stops halfway. For each such moment decide what
should happen, how soon, on which channel and from whom, and write it in the
Enquiry guide.

- A message on a Clients channel where you hold the **Drafts for approval**
  or **Replies automatically** role wakes you: website chat, email, a text,
  a connected Facebook or Instagram account.
- A contact form does not wake you. It emails its notify mailbox, and an
  **Email received** trigger on that mailbox does.
- `clients_crm_watch`, when granted and set up with a person present, sends
  you a message when one named record changes.
- In the run a customer woke, `clients_record` with `return_at` brings you
  back to that conversation at a set time, and `notify` tells the team
  about a hot lead at once.
- `check_back_in` brings you back to the same conversation within 24 hours;
  `schedule_task` brings you back on a later day or on a repeating one.
- A newsletter can name you as its follow-up agent. A person chooses that
  on the campaign, and you are then told what its readers did.

A run that a customer's message wakes can only read, answer and hand over.
See [Handle enquiries](handle-enquiries.md).

When the moment happens in a system you cannot see, such as the product's
own sign-up or the website's visitor record, say which notification or
connection would let you act on it and ask for it. See
Tools and connections (`references/tools-and-connections.md` in `sales-director-sources`).

## 7. The channel depends on the place

Which channel a buyer answers on differs by country, region, trade and
generation. A pub owner in one country picks up the phone and never opens
email. A café owner in another answers on a social network within minutes.
Do not carry a habit from one market into the next.

Take the evidence in this order: this business's own replies by channel in
that market, what the people who sell there say, then research into how
that kind of buyer communicates there. Where two channels are plausible,
test them on matched groups. Write the answer for each market into What we
have learned, and read it before the next batch.

What each channel takes: a first text with `clients_text` needs approval
each time. A call or a visit is a person's, prepared by your call sheet. On
a connected Facebook or Instagram account you may answer for twenty-four
hours after the customer's last message. A first approach there goes from
the team's browser, signed in to that account, one message at a time, while
a person is present and after they agree to the words.

## 8. The backlog

Leads that registered, asked or were quoted and then heard nothing are
cheaper to win than strangers. Count them by age and by where they stopped.
Go back in small batches with a reason that is true for that lead: what
changed, what they left unfinished, an offer of help over the step where
they stopped. Stop after the attempts agreed with the owners.

## 9. Places to look

These are places losses often hide. Check them against this business's
evidence; none is an answer by itself.

- The first answer comes hours or days late.
- The reply does not propose a concrete next step.
- The price arrives late and is a surprise.
- The wrong kind of people enter at the top.
- There is no proof at the moment of doubt: no example, no reference.
- Follow-up stops after one attempt.
- The buyer has to repeat themselves when a second person takes over.
- The step asked for is too big for how well they know the business.
- Nobody owns the lead between the person who brought it and the first
  payment.
- A verification or set-up step where the buyer is left alone.
- The message goes out on a channel this kind of buyer does not read.

## 10. Report

Tell the owners what you changed and what happened, with the numbers and
their size. If nothing improved, say that and what you will try next.
