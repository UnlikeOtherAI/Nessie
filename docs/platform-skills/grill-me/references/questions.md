# Question bank

Topics, not a script. Use this list to find what is open, then write the
question in the person's words for their project. "Skip when" removes a topic
without asking. "Default" is what to recommend, or to assume and write down,
when nothing points elsewhere.

## Product: always

| Topic | Find out | Skip when | Default |
| --- | --- | --- | --- |
| Who it is for | Only me · my team or company · our customers · other companies who run their own space in it | Never | Ask first. It decides accounts, tenancy, support and billing. |
| The problem | What people do today, what is wrong with it, how you will tell it worked | Already in the brief | One sentence and one number to watch |
| First release | The smallest thing worth using, and what it will not do | Never | One complete journey, not a slice of every feature |
| What exists | Code, designs, data, brand, a product it replaces | The repository answers it | Keep what works |
| Time and money | A date that matters and why, monthly running budget, who builds and maintains it | Side project with no date | No invented deadline |
| How it earns | Free, subscription, one-off, per use, a cut of a sale, internal saving | Only me or my team | Sell on the web first; app stores take a share of digital goods |
| What would kill it | The assumption that, if wrong, makes the rest pointless | Never | Test that one first |

## Architecture: when they want it

### Where people use it

Ask what people are doing and where they are when they use it, before you name a
technology.

| Answer | Recommend | Because |
| --- | --- | --- |
| At a desk, or found through search or a link | Web app that works well on phones | One build, no store review, instant updates |
| On a phone, occasionally | Same web app, installable | An app store listing is work without much return |
| On a phone, daily, mostly forms, lists and media | React Native, or Flutter if the team knows Dart or wants identical custom visuals on every platform | One team, two stores. React Native shares skills and code with a React web app. |
| On a phone, leaning on camera, Bluetooth, health data, widgets, watch, background work or top performance | Native: Swift and Kotlin | Cross-platform layers trail new system features, and each gap is native work anyway |
| One phone platform only | Native for that platform | Cross-platform pays off only with two |
| Local files, hardware or long offline work on a computer | Desktop app around the web interface | Keeps one interface |
| Other software uses it, not people | API first, with documentation as the product | The interface is the contract |

Then ask: which platforms at launch and which later; who holds the store
accounts; the oldest devices that must work.

### The expensive choices

| Topic | Find out | Skip when | Default |
| --- | --- | --- | --- |
| Tenancy | Do customers share one space, have teams, or need separate data? Who may see across them? | Only me | Put an owner id on every record from day one; separate databases only when a contract demands it |
| Sign-in and roles | How people get in, company sign-on, what an admin can do that others cannot, guests | Only me on one device | An existing identity provider; two or three roles; never your own password storage |
| Data | What the main things are and how they relate, size of files, what must never be lost, search | No data kept | One relational database, files in object storage |
| Server | Rules or secrets that cannot sit on the device, background jobs, live updates | Static site | One service, split later. A managed backend for a small team with simple rules. |
| Scale | People on day one and in a year, the busiest hour, the heaviest action | Only me | Design for ten times the first year's number, not a thousand. Say which part breaks first. |
| Offline | What must work with no signal, and who wins when two edits meet | Desk or web only | Read offline, write online. Full sync is a project of its own. |
| Live collaboration | Do several people change the same thing at once? | Single user | Refresh on change; shared editing only where people really collide |
| Integrations | What it must talk to, which side is the source of truth, what happens when the other side is down | None named | One at a time, behind your own interface |
| AI | Which step it improves, what a wrong answer costs, what data may leave, cost per use | None named | A person confirms anything that sends, pays or deletes |

### Languages and places

Which languages at launch and later, which countries, who translates and who
checks it. Right-to-left scripts, currencies, time zones, addresses, tax. One
language and one country: still keep text out of the code and store times in UTC
and money with its currency. Retrofitting that is far dearer than starting with
it.

### Trust and law

| Topic | Find out | Default |
| --- | --- | --- |
| Personal data | What is held about people, why, for how long, how it is exported and deleted | Collect less; delete on request |
| Sensitive areas | Health, money, children, location, employment, public sector | Say a specialist must check it. Never give the legal answer yourself. |
| Where data lives | Country rules, customer contracts | One region close to the users |
| Accessibility | Public, education or enterprise use | WCAG 2.2 AA from the first screen |
| Records | Must you prove who did what? | Log sign-ins, permission changes and deletions |

### Running it

| Topic | Find out | Default |
| --- | --- | --- |
| Hosting | What they run already, who is called at night, the budget | Managed hosting; own servers only with someone to run them |
| Downtime and loss | What an hour down costs, how much lost work is acceptable | Daily backups, and one restore actually tested |
| Release | Who approves, how often, a place to try it first, how to go back | Preview for every change, one step to production, one step back |
| Knowing it works | Errors, speed, the one number from the brief | Crash reports and that number from the first release |
| Tests | Which journeys must never break | Automate those three to five; add more where bugs appear |
| Ownership | Open or closed source, who owns code and accounts, who maintains it in a year | Accounts in the company's name, not a person's |

## Short cuts

- **Only for me:** ask what it does, where it runs and what already exists. Then
  stop. Assume the rest.
- **For my team:** add sign-in, data, hosting and who maintains it.
- **For customers:** all of Product, then expensive choices, languages, trust.
- **A platform for other companies:** all of it, starting with tenancy, roles,
  billing, data location and what each customer may change.
- **Replacing something:** ask for what people would miss, how data moves across
  and how long both run side by side.

## Answers that need another question

| They say | Ask |
| --- | --- |
| "Everyone" | Who is the first person to use it, and what do they do today? |
| "Like X but better" | Which part of X, and what would make somebody switch? |
| "It must scale" | To how many people, doing what, by when? |
| "Native, obviously" | Which feature needs it? If none, what matters: feel, speed or being in the store? |
| "Both platforms, all languages, by next month" | Which one, if only one ships? |
| "Secure" | Against whom, and what would hurt most if it got out? |
