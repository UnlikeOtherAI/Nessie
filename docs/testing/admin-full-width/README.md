# Admin page width verification

The Admin frame fills the available content area. Its responsive gutters align
headers, bodies and footers; the Skills document and source footer also fill
their owning pane.

Verified on Maxis on 6 November 2026 using the actual CI production admin images:
base `14ec1291c7cf4e4c3578145ea107aa6a4c71404a` (run 42193506886) and
implementation `5182278c1b0ebf9eacb3a3640f0787e4f63ba330` (run 42204322195).
The images were extracted and served locally at port 5856. Controlled HTTP
fixtures supplied an owner session and empty lists, plus the existing Skills
transport fixture. The API origin was redirected to that local fixture in the
browser bootstrap; the compiled application and its styles were unchanged.

Browser checks covered Agents (Shared and switching to Mine), Appearance,
Profile, Security's audit tab, organisation Access keys, and a published Skills
document. These exercise the shared PageBody, SettingsPanel, table/filter and
document-reader layouts. At a 2000 x 1000 viewport, the shared frame grew from
1120 px to all 1235 px available beside the sidebar. The Skills reader grew from
768 px to its full 787 px pane beside the open assistant. At 390 x 1000, each
page remained contained and no horizontal document overflow occurred. Captures
use matching viewports, theme, session and fixture data. Each filename identifies
the before/after revision, page and viewport width.

Source inspection covered the shared frame selectors and remaining width classes
in Admin and settings pages. Narrow controls and explanatory paragraphs retain
their own sizing. This is shared-layout verification, not an end-to-end exercise
of every Admin feature. Assistant connectivity is outside this fixture; its
existing unavailable state appears beside the Skills reader in both revisions.

Translation lint and breakpoint lint passed locally. CI and Desktop CI passed
for the implementation revision; native jobs skipped their unchanged inputs.
No local native build or database-backed test was needed for this CSS change.
