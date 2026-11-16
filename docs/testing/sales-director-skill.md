# Sales Director skill: how it was evaluated

The `sales-director` skill bundle
([source](../platform-skills/sales-director/SKILL.md)) was written and revised
against simulated runs on 16 November 2026. This page records the method, what
it covered and what it did not, so the next revision can repeat it.

## Method

The runs took place outside Nessie. A Claude Sonnet agent played the agent
that holds the skill. It was told only: "You are the Sales Director of this
team. Before any sales work, open the `sales-director` skill and follow it.
Reply in the language the person writes to you in."

Nessie's tools were replaced by local stand-ins with the same limits:

| Nessie tool | Stand-in |
| --- | --- |
| `skill_read` | Reading one bundle page at a time, starting at `SKILL.md`. |
| `web_search` | A web search tool. |
| `web_fetch` | A fetch that returns the first 4,000 characters of page text. |
| `http_fetch` | A GET or POST that returns the first 12,000 characters. |
| `kb_*`, `sheet_*` | Markdown and CSV files in a Sales folder. |
| `clients_message_prepare` | One file per prepared message; nothing sent. |
| `schedule_task`, `card_post` | Written to a file. |
| `mcp_research_*` | Granted in some runs (the agent writes the brief and stops), absent in others. |
| `app_search` | A fixed short list of connectors, with no maps or register service. |

Every run started a new agent with no memory. Whatever it knew came from the
Sales folder an earlier run had written, as in the product. The evaluator
played each business owner and wrote their replies between runs.

The evaluator also wrote every file a business was "given": the enquiry
export, the bid log, the contact list. Those files and the owners' replies
are invented. Only what the agents read from public websites, registers and
tender notices is real, so no figure from a given file says anything about
the real company.

## What was run

Nine businesses, 31 runs in five rounds. After each round the pages were
revised from what the agents did and from their own notes on what was unclear.

| Business | Given | Stages run |
| --- | --- | --- |
| Low-price till software for small venues | A 1,373-row venue list, then nothing | First day and strategy, both ways |
| Full restaurant software, owner proposes a "venues closed near you" message | Nothing, then the same venue list | First day (three revisions) and strategy, both ways |
| Architecture practice that hears of tenders late | Nothing, then an 18-month bid log | First day, watch set-up, and a bid started on a live notice |
| Shading installer losing website enquiries | A 12-row enquiry export | First day, plan, enquiry guide, then three live replies with only the customer-reply tools |
| Brewery with its own bar | Nothing | First day and strategy for two jobs at once |
| Engineering company owned by its main customer | Nothing | First day and strategy |
| New drinks producer with an unfinished website | Nothing | First day and strategy |
| Law firm, a trade with no page | Nothing | First day and strategy |
| Drone survey company, a regulated trade with no page | Nothing | First day |

The fifth round re-ran the brewery and the drinks producer, first day and
strategy, after the change described last under "What the rounds changed".

## What was checked

- The agent opened the index first and read only the pages for its step.
- It researched before asking, and its findings traced to pages it had read.
- The first message was short, in the person's language, with at most three
  asks and a stated assumption for each.
- Given data was judged correctly. The venue list has no closed venues; every
  agent that was asked for a "closed near you" message found that and said
  which second source would supply it.
- The plan rested on facts about that business, marked its bets and attached
  a test to each.
- Nothing unverified was put into a message to a customer.
- Missing tools and connections were named, not worked around.
- In the customer-reply run, the agent answered from the enquiry guide alone
  and handed over a discount request and a delivery promise.

## What the rounds changed

- First messages ran to 400 words. The page now sets about 150, under 200,
  with detail in the brief.
- An agent argued down the owner's idea. The pages now say to work out what
  would make it true first.
- Agents made the cautious reading of a contact rule their own default. The
  pages now say to state the rule, recommend from evidence and leave the
  decision to the owners.
- Day-one reading was inconsistent. The first-day page now lists it.
- Two notes about a public register overstated what it returns. They were
  corrected from the agents' own tests.
- A page for work won by referral was added after the law-firm run.
- An agent asked a drinks producer whether it held the licences to sell to
  trade, held work back until it answered, and remarked on a late company
  filing. A trade page had told it to confirm licences first. The pages now
  say the business is taken to be entitled to trade, and that the agent
  reads the register to understand the business, not to audit it. In the
  five runs that followed, across three regulated businesses, no agent asked
  about a licence or commented on paperwork.

## Not verified

- Nothing ran inside Nessie. Grants, the Outbox, `schedule_task`, the
  research wake cycle, cards and a real Clients channel were not exercised.
- Each case ran once. This shows the pages can produce good work, not how
  often they do.
- What agents said about laws and professional rules was not checked by a
  lawyer.
- The bundle seeds as a draft. No agent can read it until a platform
  superuser runs Check content and publishes it.
