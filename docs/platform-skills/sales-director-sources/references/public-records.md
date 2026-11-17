# Public records

Most countries publish who trades, who is licensed, what is being built and
what public bodies want to buy. These records are the most reliable base for
a prospect pool and for watching opportunities. This page says how to find
them and use them. The named sources are starting points: check that each
still exists and what it covers before you rely on it.

## Kinds of record and what each gives you

| Record | Gives you |
| --- | --- |
| Company register | Legal name, id, address, officers, founding and dissolution dates, sometimes size and filed accounts. |
| Trade or business licence register | Who is allowed to do a regulated activity, and where. |
| Premises, food, alcohol or hygiene registers | Every venue of a kind in an area, often with dates and inspection results. |
| Planning and building permit registers | Who is about to build or alter what, and who their agents are. |
| Procurement portals | Tenders, early notices, contract awards, the winners and values. |
| Published contracts and spending | What a public body already pays, to whom, and when contracts end. |
| Statistical registers | Counts of businesses by trade, size and area: how big a group really is. |
| Charity, school, health provider registers | Complete lists of those organisations with contacts. |

## Finding a country's records

Search for the record kind with the country and "register", "open data" or
"API", in the local language as well as English. Look for the official body,
then check whether it offers a search page, a bulk download or an interface
for programs. Ask the owners which registers and portals their trade uses;
they usually know two you would not find.

## Starting points

- **United Kingdom**: Companies House (its interface needs a key, which is
  free to register for; it also publishes a free file of all live
  companies); Find a
  Tender and Contracts Finder; Public Contracts Scotland, Sell2Wales and
  eTendersNI; the Food Hygiene Rating Scheme data; each council's planning
  and licensing registers; the Charity Commission register.
- **Czech Republic**: ARES for one company or sole trader at a time; for
  whole populations the open-data files of the Register of Economic
  Subjects (RES, with activity codes, founding and end dates), the Register
  of Persons (ROS, with establishments) and the food inspectorate's list of
  registered food businesses; the Register of
  Contracts (Registr smluv); the National Electronic Tool (NEN) and the Public
  Procurement Bulletin (Věstník veřejných zakázek); the trade licence
  register.
- **European Union**: Tenders Electronic Daily (TED) for tenders above the EU
  thresholds.

For any other country, build the same list and save it in the Sales folder.

## Interfaces checked in November 2026

These answered `http_fetch` without a key when this page was written. Check
each before relying on it; addresses change.

- **Find a Tender**, notices in Open Contracting format, newest by update
  time:
  `https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?limit=5&updatedFrom=2026-11-15T00:00:00`
- **Tenders Electronic Daily** (European Union), `POST` with a JSON body to
  `https://api.ted.europa.eu/v3/notices/search`, for example
  `{"query":"FT ~ \"test bench\" AND publication-date >= 20260901","fields":["publication-number","notice-title","buyer-name","buyer-country","deadline-receipt-tender-date-lot"],"limit":5}`.
  `FT ~` searches the full text of a notice. Name the fields you want: a
  notice returned whole carries its text in every language and fills the
  response by itself.
- **Contracts Finder**, the same format:
  `https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom=2026-11-15&size=5`
- **Companies House advanced search** (United Kingdom). Counts of companies
  by activity code, status, place and incorporation date. The example
  uses 43910, the code for roofing; look up a trade's code in the
  published list of UK activity (SIC) codes:
  `https://find-and-update.company-information.service.gov.uk/advanced-search/get-results?sicCodes=43910&status=active`
  The same query at `/advanced-search/csv` returns a file of up to 5,000
  companies with number, status, incorporation date, activity codes and
  registered address. The file is far larger than a fetch shows, so a
  person downloads it. Split a larger result by incorporation date. To
  narrow by place, add `registeredOfficeAddress=<town>`; it matches any
  text in the address, so a street named after another town also matches.
  The count appears in the page text as "<number> results". A
  company is counted under every activity code it lists, so a count
  overstates the specialists, and the address is the registered office,
  which is often an accountant's.
- **Companies House complete file** (United Kingdom): every live company in
  one free download, listed at
  `https://download.companieshouse.gov.uk/en_output.html`. Use it when the
  pool is a whole country.
- **Czech open-data files**, complete and free, each far larger than a fetch
  shows, so a person downloads them:
  the Register of Economic Subjects at
  `https://opendata.csu.gov.cz/soubory/od/od_org03/res_data.csv` (about 3.5
  million subjects with activity code, founding date, end date and
  address); establishments from the Register of Persons at
  `https://www.szrcr.cz/images/dokumenty/ROS/Otevrena%20data/ros02_data.csv`;
  registered food businesses from the food inspectorate, a monthly workbook
  linked from `szpi.gov.cz`. These files carry no phone or email, the
  address is the registered seat, an activity code describes the operator
  and not each of its premises, and a registration does not show that a
  place is open today. They are for counting and for signals; contacts come
  from another source.
- **ARES**, one subject by its id (IČO):
  `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/<ico>`
- **ARES trade licence records** for one subject, listing its premises:
  `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty-rzp/<ico>`
  End dates are often missing, so a premises shown as ended does not tell
  you when it closed.
- **ARES search**, `POST` with a JSON body to
  `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat`,
  for example `{"start":0,"pocet":50,"sidlo":{"kodObce":500496},"czNace":["56"]}`.
  Activity codes are filled for few subjects: this query returns a small
  part of the food and drink businesses in a municipality, not all of them.

One notice can fill a whole response. Ask for a few at a time and narrow by
date. Where the interface has no filter for what you need, read each day's
notices and filter them yourself by title, buyer, classification codes,
value and deadline. To find one known notice, searching the portal's site is
quicker.

## Check coverage before you trust a source

Ask a source how many records it holds for a case where you know the answer
roughly: every restaurant in one town, every tender one buyer published last
year. If the count is far from what you expect, the source is partial. Say
so and find what covers the rest. A commercial list is usually one dated
snapshot: it shows what existed then, and showing what opened or closed
since needs a second, later copy.

## Reading them

- An open interface: `http_fetch`. Read the documentation page first with
  `web_fetch` to learn the address and the fields. Many procurement portals
  publish notices in the Open Contracting data format; look for "developers",
  "open data" or "API" on the portal. You are shown about twelve
  thousand characters of a response, its start and its end, so ask for small
  pages of results.
- A plain web page: `web_fetch`. To find one company's register entry,
  search for its legal name with the register's name and fetch the result.
- A page that needs scripts or a sign-in: the cloud browser tools, if you
  were granted them. Signing in is the person's own action
  (`browser_login_request`).
- A source that needs a key or a paid account: do not work around it. Name
  the source, what it would add and what it costs if you know, and ask.
  `http_fetch` cannot use a stored key, so such a source needs a connector;
  until then use its free download or its public search page. See
  [Tools and connections](tools-and-connections.md).

## Rules

- Record the source and the date read for every row you take.
- Note the source's stated terms of use in the Sales brief.
- A register tells you a business exists, not that it is a good prospect.
  Score it with your own fields.
- An activity code can describe a different trade from the one its name
  suggests. Read fifty names under a code before you use it.
- Registers lag. Check a sample against the live web before you write to
  anyone on the strength of a record.
