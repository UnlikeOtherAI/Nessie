# Wireframe evidence

These are fictional Finance prototype screens, rendered from
`1231d39dcbd958cf3ea7b849c6b584f3bd705692` with the unmodified WF CLI at
`47aaeeec9a75afc6ad57d1d93aef6c2f9f9882bf`.

All 658 desktop and phone routes appear in the 110 labelled contact sheets.
`index.json` maps each route to its sheet. Desktop uses 1280×900; phone uses
390×844. Full-page captures preserve content below the initial viewport.
`overview.jpg` and `phone-overview.jpg` are full-size opening screens.

There is no previous Finance prototype at base revision
`1dfce02dafbf221bda99b118fd26db2a5fa8efa3`, so every Before cell is a new state.
The PR embeds a Before/After row for each route, reusing the labelled sheets
to keep its description within GitHub's size limit. Existing Nessie screens
are only simulated context; no production page is changed.

`screenshots.json` records the successful render, image and geometry check.
Its zero-click count is intentional. Navigation and invoice/access journeys
are checked by a separate full run of `verify-prototype.cjs`.
