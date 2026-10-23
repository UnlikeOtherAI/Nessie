# Homepage team links

The signed-in homepage lists the visitor's teams above the product tour. Each
whole card is a link to the tenant address supplied by the landing-teams API.

The tour's viewport-dependent negative margin must stay within the 48px space
below those cards. Previously it grew without a lower bound: on tall windows,
the transparent tour columns covered the lower rows and intercepted the pointer.
The lift is now capped at that spacing. The team grid, destinations, keyboard
navigation and signed-out homepage are unchanged.

## Browser verification

Run on Maxis, headless, outside CI:

```powershell
$env:CHROMIUM_PATH='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$env:TEAM_LINKS_SCREENSHOTS='C:/Users/ondre/Projects/nessie-evidence/home-team-links/after'
pnpm --filter @nessie/web test:e2e:team-links
```

The harness starts this worktree's Vite server on port 5494 (`WEB_E2E_PORT`
overrides it), checks the served Vite entry and stops its server when finished.
Six synthetic teams exercise all rows at 1280×900, 1440×1600, 2560×2160,
900×1200 and 390×844. Nine points on every card must hit the link and activate
its hover state. Every card must navigate through a real click, or a tap on the
phone; keyboard focus and Enter must also work. External requests are mocked,
including the destination pages, so no real account or team is changed.

`TEAM_LINKS_CAPTURE_BEFORE=1` records the baseline without pointer navigation;
it must reproduce at least one blocked point. It still checks keyboard navigation.
Use the same harness on the base and final product source. Screenshots show the
full starting viewport, the last card's pointer state, and its keyboard focus.
The mock destination only verifies the exact link URL; its UI is not part of
this change. `results.json` records every blocked point and the intercepting
element's class.

## Recorded evidence

The checked-in `before/` and `after/` captures use the same synthetic directory,
browser, fonts, viewport and screenshot sequence. Product source before is
`d2eedca7ec`; the baseline harness revision is `0ba5cbda1b`. The fixed source
is `0db47bced8`. The checks ran on Maxis with headless Microsoft Edge.

| Viewport | Blocked points before | Blocked points after |
| --- | ---: | ---: |
| 1280×900 | 0 | 0 |
| 1440×1600 | 45 | 0 |
| 2560×2160 | 54 | 0 |
| 900×1200 | 0 | 0 |
| 390×844 | 0 | 0 |

Every after case passed all six pointer destinations and the keyboard path.
Web lint and type checking passed through Turbo; translation lint passed for
all supported locales. No native, API or database behavior changed.
