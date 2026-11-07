# Finance journey-review evidence

These fictional screens document the prototype audit, not production Finance.
`index.json` maps every labelled state to its route, viewport, journey and
Before/After sheet. Desktop is 1280×900; phone is 390×844. Each sheet preserves
the full page and prints the route/state above its image. D labels identify
desktop states; M labels identify phone states.

There are 620 visibly changed route states and 128 additional retained outcomes,
shown in 80 sheets. The PR embeds a Before/After table row for each labelled
state. Reusing labelled sheets keeps the description within GitHub's size limit.
New routes and newly retained outcomes have no earlier equivalent; their Before
cells say New. Unchanged pages visited during verification are omitted.

Before images render the actual base wireframe tree
`a5aa6e0c19321528baecc7248f74f31dd453e033`. It is identical at task base
`a7a752b53210534275fd052b6c9852f9fd37090a` and the original screenshot source
`482627f66acc8bca45a3aba3024e85509e8f4859`. Matching original captures are reused.

After images identify their actual source in `index.json`. The full sweep used
`85e462fc8788922b96b616c36d6cbecb5b3460b2`; final source
`d0d66f8e03b834b701d9190371beb889b53680c8` changes only six rendered list routes.
Those six and all continuous outcomes use final-source captures. Other page
definitions have identical rendered content after generated IDs are removed.

- `full-navigation.json`: 1,094 routes, 9,292 route/overlay actions. Route,
  geometry and image checks passed. Two legacy summary assertions failed on
  hidden-node strictness; raw failures are preserved.
- `focused-navigation.json`: final six routes, 114 actions, both legacy
  invoice/access journeys, zero findings after correcting that selector.
- `journeys.json`: all 76 continuous desktop/phone cases passed at final source.
- `schema.json`: final WF schema validation, zero errors/warnings.

See [the audit](../../journey-audit.md) for all six review rounds, benchmark
coverage, environment details and prototype limits. The original 4 November
evidence remains in the parent folder with its original provenance.
