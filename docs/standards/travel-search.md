# Travel search and web pictures

Two ordinary builtins in the `web` category that a family's Atlas
([Nessie recruits](nessie-recruits.md)) works with and any agent may hold.

## `flight_search`: Kiwi.com

Kiwi.com publishes its flight search as a public remote MCP server,
`https://mcp.kiwi.com`, with no sign-in. Booking.com's official MCP server is
for approved partners only and easyJet and Ryanair publish none, so flights
come from Kiwi.com and stays from the cloud browser.

- **One read-only call.** `runFlightSearchTool`
  (`worker/src/run/pa-tools/flight-search.ts`) sends one JSON-RPC `tools/call`
  of Kiwi.com's `search-flight` through `safeFetch`, with a 45-second limit.
  Nothing is booked, held or signed in to; the only data sent is the search:
  places, dates, how many adults, children and infants, and bags.
- **The tool's own names.** Dates are `YYYY-MM-DD` and become Kiwi.com's
  `dd/mm/yyyy`; bags, stops, hours and nights map one to one
  (`kiwiSearchArguments`). The answer is read from `structuredContent` (or the
  text content) and checked by schema (`readKiwiSearch`): the itinerary list
  is required, so a refusal, a changed answer or one without its itineraries
  is a tool error, never an empty result. An empty or unreadable result is
  asked for once more before it fails.
- **What the model reads.** One line per itinerary, cheapest first
  (`describeFlightSearch`): price for all the travellers and bags searched,
  each leg's times, route, stops and flights, the bags the price includes,
  the booking link and the destination picture. The first line says when it
  was searched. Kiwi.com's price may differ from the airline's own site; the
  [family-holidays skill](../platform-skills/family-holidays/SKILL.md) says
  when to check there.

## `web_picture_save`

`runWebPictureSaveTool` (`worker/src/run/pa-tools/web-picture-save.ts`) reads
one picture from a public `https` address through `safeFetch` (20 seconds, at
most 10 MiB), trusts its first bytes rather than its content type
(PNG, JPEG, GIF or WebP, `sniffPictureMime`), and stores it through the one
`FileService` as the run's person's upload, exactly as `browser_download`
does. Its attachment id can go in an email block's `pictureId` or with
`send_message`. Beside the file it writes a `web_pictures` row (the source
address): its bytes are the public internet's, so a run that reads it records
no disclosure source (`admitAttachmentRead`) and an email that shows it waits
for nobody's Send. Without the row the file reads as the person's own, which
only restricts more. Who may read the file is unchanged, and nothing here
publishes it: the email-media pipeline publishes a rendition when an email
uses it. A run that acts for nobody stores a file with no owner, which nothing
can then send.

## Verification

`pnpm --filter @nessie/worker exec node --test --import tsx test/atlas-travel-tools.test.ts`
covers the argument mapping, the answer's lines and the picture sniffing. A
live search is part of Atlas's conversation check in
[family helpers](../testing/focused-gates/family-helpers.md).
