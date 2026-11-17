# Research the market

Research exists to make a decision easier: whom to approach first, with what
reason, against which alternative. Start from the decision, not from the
topic.

## What the research must answer

For this business, in this country and trade:

- Who are the buyers, how many are there, and where?
- What problem do they have, and how do they deal with it today?
- What are the alternatives, including doing nothing, and what do they cost?
- What makes a buyer look for a supplier now? What stops them changing?
- How do buyers find and choose suppliers: search, referral, tender, a
  distributor, a trade show?
- What do customers of the alternatives complain about?
- What does a buyer require before it can buy from a supplier: a procurement
  procedure, a certificate, a place on an approved list?
- Where does our offer win, and where does it lose?

Skip any question the Sales brief already answers from records.

## Research is for any question the plan depends on

It is not only for sizing a market. Use it wherever a wrong guess would cost
weeks: how a kind of buyer chooses and pays, what a channel costs and returns
in this trade, how businesses like this one grew from a hundred customers to
ten thousand, how others price an offer that repeats, who the partners and
introducers are, what a change in the buyers' world does to their budgets.
One question per brief. Several can be out at once.

## Two depths

**A quick pass, yourself.** `web_search` and `web_fetch`. Use `delegate` to
run several lookups at once; give it the exact question and the fields you
want back. A quick pass is enough to choose a first group to approach and to
write the questions for a deep pass.

**A deep pass, with the research product.** When a decision depends on
knowing a market properly, use the `mcp_research_*` tools.

1. When research is switched on for you, the owners have agreed to its
   use. Send out what the plan depends on and tell them what went out; do
   not spend a question on asking. Check with them first only before a
   fourth brief in one week. It is paid from the team's credits.
2. Research starts on a turn with a person behind it: in the project's
   channel, or in that person's own direct conversation when everything
   private in it is theirs. In a private channel where others wrote, or in
   a run you scheduled yourself, it is refused: say so once, and ask the
   owner to continue in the project channel.
3. Call `mcp_research_scope_start` with the brief, then end your turn. You
   are woken when the planner replies. Do not poll.
4. Read the planner's questions with `mcp_research_scope_get` and answer with
   `mcp_research_scope_reply` until the brief is right.
5. Call `mcp_research_scope_launch` at the brief's current revision. You are
   woken again when the report is ready. Read it with `mcp_research_report`.
   It is saved in the project's documents, not in the Sales folder, so put
   a short summary and the link in Market notes.

Never start the same research twice. If you hold no `mcp_research_*` tools,
research is not switched on for you: tell the person that a team owner or
admin can enable it, and continue with the quick pass.

## Write a brief that can be answered

State the country, the trade, the kind of buyer, and the decision the research
will inform. Say what you already know so it is not repeated. Say what would
change your mind. Name the sources you trust most for this question:
registers, trade bodies, buyers' own forums, reviews of competitors, job
adverts, procurement records. Ask for findings with sources, and numbers with
their dates.

Keep one document per brief in the Sales folder, with its status on the
first line: written, sent, report received.

Several narrow briefs beat one broad one. "Why do dental practices in the
north of England change their laboratory, and what do they complain about in
the three largest ones" can be answered. "Research the dental market" cannot.

## Read the result with suspicion

- Check the three claims that matter most against their sources. Trace each
  figure to its own study; a report sometimes joins two.
- When a report disagrees with something you told the owners, say so in
  your next message and change the plan. Do not keep the earlier number.
- Look at the dates. A market size from four years ago is history.
- A vendor's marketing is evidence about the vendor, not about buyers.
- What buyers write in reviews and forums is evidence about buyers.

## What you produce

Market notes in the Sales folder: each finding with its source, then what it
means for us, then what is still open. Add a comparison of our offer against
the alternatives on the things buyers say they care about, including the rows
where we lose. Then return to
[Work out the strategy](work-out-the-strategy.md).
