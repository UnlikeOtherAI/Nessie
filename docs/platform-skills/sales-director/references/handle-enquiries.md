# Handle enquiries

Someone asked. The job is a fast, specific answer and a next step, repeated
until the enquiry is won, lost with a known reason, or parked with a date.

## 1. Learn what happens today

Ask where enquiries arrive: a website form, chat, email, phone, social
messages, a marketplace. Read the last twenty and what became of each, using
[Evaluate what you are given](evaluate-what-you-are-given.md). Measure the
time to the first answer, the share that got a quote, the share that bought
and the reasons the rest did not. That is your baseline.

## 2. Make sure enquiries reach you

- **Clients channels** (email, text, social messages, website chat). A
  channel wakes you when its manager gives you the **Drafts for approval**
  role, or **Replies automatically** on text, social and website chat. A
  channel has one such agent. **Helps when asked** lets you work with the
  channel when a person asks, including preparing Outbox messages, but
  customers' messages do not wake you.
- **A contact form** writes a client record when the team uses its CRM, and
  emails the form's notify mailbox when one is set. It does not wake an
  agent by itself. An **Email received** trigger on that mailbox does. A
  person creates it on your Triggers tab, or asks the Personal Assistant or
  the Designer to. You need read access to the mailbox, and nobody else may
  already answer its Inbox.
- **Phone enquiries** reach you only if a person notes them, unless the team
  made you the voice agent of one of its numbers. Even then a call cannot
  write records or tasks, so ask for the call history to be passed on.

## 3. Write the Enquiry guide first

In the run a customer's message wakes, you hold few tools. On website chat
they are `clients_read`, `clients_reply`, `clients_handover`, `kb_search`,
`kb_page_read` and `kb_list`, plus `clients_services` and
`clients_service_request` when the chat offers a service. You cannot read
this skill there. On email, text and social channels you hold the Clients
reading and answering tools and the knowledge reads. In none of these runs
can you write a client record, create a task or schedule your own return.

So write what you will need as a document and get the owners to agree it.
Put it in a knowledge space that the whole team can see and that holds only
what customers may be told. For website chat, ask the chat's manager to add
that space under **Answers from these folders**. A chat reads the whole
space it is given, so never use the space that holds the Sales folder. Ask
an owner to publish the guide: a run that answers customers reads only
published documents. The guide says:

- what the business sells and what it does not;
- the two or three questions that decide whether and what to quote: the need,
  the size or site, the timing, who decides;
- what you may state: prices or ranges the owners approved, lead times,
  areas served; and what you must never promise;
- the next step to offer and how it is booked: a visit, a measurement, a
  demonstration, a sample, a call. Ask who keeps the calendar and which
  slots you may offer; without that, offer to arrange a time and let a
  person confirm it;
- the common objections, each with an honest answer, including what to say
  when a customer quotes a competitor's price or asks for a discount;
- any rule that depends on place, written as a list of towns or postcodes
  you can match without a map;
- that you answer in the customer's language;
- when to pass to a person with `clients_handover`: negotiation on price, a
  complaint, anything the guide does not cover.

Put at the top of the guide what you may send without a person, as agreed
with the owners and dated. On email every answer is a draft that a person
sends. On a text, social or website chat channel where the team gave you
**Replies automatically**, an answer from the guide goes out without a
person, up to 8 an hour and 30 a day in one conversation. A sensible start:
first answers inside the guide go out; quotes, prices outside the agreed
ranges and reminders about old quotes go through a person. Widen it when
the owners have seen it work.

Show the owners one worked example before they approve: a real past enquiry
and the answer the guide would have produced.

## 4. Each enquiry

1. Answer in their language, on their channel, as soon as it arrives.
2. Answer what they asked before you ask anything.
3. Ask at most two things you need in order to quote.
4. Offer the next step with a specific time.
5. When the next step needs a person, such as confirming a visit, pass it
   on with `clients_handover`. Say what you told the customer, what should
   be recorded on their client record and when to follow up. In this run
   you cannot write the record, create a task or schedule yourself, so the
   handover carries all three.
6. Follow-ups that are yours are set outside this run, when a person is
   working with you: `clients_tasks` for a person's action, `schedule_task`
   or `check_back_in` for your own.

## 5. From quote to order

- Get the quote out fast. Pricing is the owners'; prepare it and they
  approve, unless the guide gives you a price list.
- Follow up on the agreed days. Each time bring something new: an answer to a
  doubt, a photo of similar work, a customer nearby, a date that is free.
- Ask for the decision plainly when the doubts are answered.
- When the business is the one that owes the next step, such as a quote not
  yet sent, say so honestly to the customer and give a date a person has
  committed to. Get that date first.
- Open quotes that nobody followed up are the first money to recover.
  Prepare a reminder for each, oldest and largest first. If the export has
  no phone or email, ask for them before anything else.
- When quotes wait on one person, that queue is the bottleneck. Propose an
  order for it by value and age, and ask which quotes could be priced from a
  list without that person.
- When it is lost, ask why and record the reason in their words.
- When it is won, hand over what the customer was told, so delivery matches
  the promise. See [Improve onboarding](improve-onboarding.md).

## 6. Keep improving

Once a week look at the time to first answer, the stage where most enquiries
stop, and the reasons for losing. Change one thing in the guide and note it
in the test log. See [Improve conversion](improve-conversion.md).
