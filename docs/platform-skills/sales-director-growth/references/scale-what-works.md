# Scale what works

A goal counted in customers, whether fifty large accounts or ten thousand
small ones, is not reached by researching prospects one at a time. It is reached by proving something small, repeating
it with data and batches, and adding ways for buyers to arrive without you
finding each one. This page gives the order.

## 1. Size the whole road first

Agree first what counts as one customer and over what period: a company, a
site, a contract, a paying account. One buyer who pays for forty sites may
be one customer or forty, and the answer changes the road. Check that the
offer's own cycle fits the definition: a yearly service cannot produce a
customer who "bought twice this year".

Then work backwards from the goal with the business's own rates. Where a
rate is unknown, use a range and mark it as a bet.

- customers wanted, and by when;
- if only repeat or paying customers count, the first-time customers needed
  to get them;
- the conversations, trials or quotes needed to win one customer, and the
  step where a buyer must try it first, such as a sample, a tasting or a
  visit;
- the contacts needed to get one conversation;
- so: the contacts needed in total, per month and per working day.

When buyers come to the business, size the same road in the units that
apply: the visitors or enquiries needed, or the introducers needed and the
clients each one sends, and the hours of the people who win and do the
work.

Check the goal against what others reached: the customer count of the
largest competitor and how long it took. Show ranges, not single numbers,
and name the one rate the answer depends on most.

Set that beside four limits:

- **The pool.** How many buyers of this kind exist, from a record you can
  count. If the road needs more contacts than the pool holds, approaching
  this group cannot reach the goal alone.
- **Sending.** How many messages a day can go out through the channels the
  team has, and who sends them.
- **Answering.** How many replies, quotes and calls the people here can
  handle in a day, and how many visits or tastings they can make in a week.
- **Delivery.** How many new customers the business can serve, and what it
  must add at each stage: people, stock, partners. Set what one more
  customer costs to serve beside the price. If serving costs more than the
  price, selling more makes it worse; settle that before the second rung.

Then check the money for each route, as a small table in Road to the goal:
what one customer pays and when; what it costs to deliver to them and
support them; what it costs to win one, people's time included; how long
customers stay; how many months pass before a customer has paid back what
winning them cost; and the cash tied up before the next rung pays for
itself. Mark each guess as a bet. A route that reaches the number and runs
out of cash on the way has not reached the goal.

Say which limit binds first. When the pool is too small, more ways of
reaching it do not help. The choices are to widen who can buy, or to agree
a different goal, such as orders or revenue, which one customer buying
again does serve. Count each wider group from a record before you propose
it. When the pool is large enough and reaching it is the limit, add routes
where buyers come to you (Get found (`references/get-found.md` in `sales-director-ongoing`)) or where others sell
for you (Partners and resellers (`references/situation-partners-and-resellers.md` in `sales-director-tenders`)).
Put the choice to the owners with the numbers.

## 2. Climb in rungs

Each rung is several times the last. Five to ten times, as in 20, 200,
2,000, is a starting point where buyers decide within days. Choose the step
from how long a buyer takes to decide and how many replies the people here
can answer. Before a rung, write
in the Test log what it must show to earn the next one: the reply rate, the
customers won, the cost of one customer, complaints and opt-outs, and whether
answering and delivery kept up. A rung that misses is a finding. Change one
thing and repeat that rung.

Every new group of buyers, every new channel and every new message starts
again at the first rung.

## 3. Get data in bulk

Thousands of rows come from files and connections, never from searching one
by one.

- Find the record that lists the buyers in bulk: a register export, a
  licence register, a trade body's member list, the team's own CRM, a places
  service. Public records (`references/public-records.md` in `sales-director-sources`) has what is known.
- Ask the source how many rows match before you plan around it. When the
  pool is a whole country, prefer the register's complete file to many
  capped exports.
- Exports are often capped. Split one query into several under the cap, by
  region, date range or first letter, and check that the parts add up.
- `http_fetch` shows about twelve thousand characters of a response, the
  start and the end with a note where it cut. A larger file has to arrive
  as a file. If you hold the browser tools, `browser_download` saves one of
  up to 25 MB; otherwise ask a person to download it, or ask for the
  connection. A download request is one line per file: the address to open,
  the button to press, the name to save it under. Ask for Excel, not CSV:
  see Evaluate what you are given (`references/evaluate-what-you-are-given.md` in `sales-director-strategy`).
- Your own tools work on thousands of rows, not hundreds of thousands, and
  cannot join files. For a whole register, say exactly which rows and
  columns you need and ask a person to cut and join it in a spreadsheet
  program, or ask for a connection that does. Name this as the limit it is.
- Record for each file the source, the query, the date and the row count.

## 4. Run each batch through the same line

1. Start from one file with duplicates removed on the register id. Above a
   few thousand rows, a person prepares that file.
2. Remove customers, past refusals and do-not-contact entries.
3. Keep only the rows that meet the definition, using fields the file has.
4. Score with fields the file has. Look-ups on the web are the expensive
   step, so spend them only on the top slice.
5. Fill the missing contact and signal fields for that slice: `delegate` in
   batches for web look-ups, a task set for steps that need no web.
6. Check twenty rows of the slice by hand against the live web.
7. Prepare the messages, get the batch approved, send at the agreed daily
   rate.
8. Write every outcome back to the pool: sent, replied, customer, refused.

Measure the line on a small batch before you plan the next rung: rows
looked up in an hour, the share that could be resolved, which fields came
back. Plan from those measured rates, not from a hope. Then say what one
batch costs in look-ups, in money and in people's minutes, so that the
owners see the cost of the next rung before they approve it.

## 5. Stay personal with a column

At twenty rows you read each prospect's site. At two thousand, the personal
fact has to come from data that exists for every row: the date a company was
formed, a new premises, a planning application, an award, a contract won, a
customer of yours two streets away. Choose signals that a source can supply
for the whole batch, put each in its own column with its source, and write
the message around the column. Read twenty finished messages before a batch
is approved. A row with an empty signal gets no message.

## 6. Know how each channel sends at volume

- The Outbox takes the messages you prepare, twenty-five in a call and up
  to a thousand in one request, by email or text. A person who answers on
  that channel sends or schedules them.
- `clients_batch_propose` sends one message to many people after a channel
  manager approves it, at twenty a minute. How many a batch may hold is the
  team's setting: read it with `clients_outreach_read`, action
  `settings_get`. The usual limit is 500 and the ceiling is 10,000. A batch
  marked as marketing reaches only records with confirmed consent, so it
  does not carry a first approach to strangers.
- A newsletter reaches one of the team's contact lists. A person presses
  Send.
- A list reaches Clients when a person imports it, up to 10,000 rows a
  file.
- When the road needs more volume than these carry, say so with the number,
  and ask how the team wants to send: more people sending, a mailbox for the
  purpose, a connected sending service.

## 7. Add the routes that do not need you for each prospect

Contacting buyers one group at a time wears out. Before it does, start the
routes that grow without it, each at its own first rung:

- buyers who search and find the business: Get found (`references/get-found.md` in `sales-director-ongoing`);
- customers who buy again and bring others:
  Keep in touch (`references/keep-in-touch.md` in `sales-director-ongoing`) and
  Improve onboarding (`references/improve-onboarding.md` in `sales-director-enquiries`);
- other businesses whose customers need this:
  Partners and resellers (`references/situation-partners-and-resellers.md` in `sales-director-tenders`).

When the goal counts customers who are still customers, the count is those
at the start, plus those won, minus those lost. Keeping one usually costs
less than winning one.

## 8. Keep it honest

- A recurring `schedule_task` re-reads each source and marks new entrants.
  New entrants are often the best signal. Keep your schedules few: at most
  25 can be active at once.
- Send the owners one table a week: the rung, contacts, replies, customers,
  the cost of one customer, which limit binds next, and the decision you
  need from them.
- Stop a rung early when complaints or opt-outs rise. A damaged name costs
  more than a slow month.
