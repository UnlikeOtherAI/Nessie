# Dashboard charts and arranging on the native screens

The native dashboard screens (`mobile/modules/nessie-chat/ios/Dashboards`,
`android/.../chat/dashboards`) draw every widget kind with `packages/mobile-ui`:

| Shape | Component |
| --- | --- |
| Line, area and column series, stacked or not, straight, stepped or curved, with gaps | `NessieSeriesChart` |
| Horizontal bars, one series or several, also below zero | `NessieBarRows` |
| Donut, folding past eight slices into "Other" | `NessieDonutChart` |
| Gauge | `NessieGauge` |
| Scatter | `NessieScatterChart` |
| Sparkline on a stat | `NessieSparkline` |
| Cell bar in a table | `NessieDataCell` with a share |
| Metric icon on a stat | `NessieIcon` beside the card header |

Edit mode uses `NessieArrangeGrid` with the web's breakpoints (12 columns from 900, 8 from 600,
4 below, drawn as one column) and widget size limits. It saves with
`PUT /api/v1/integrations/dashboards/:id/layout` and `If-Match`, and seals a version on Done.

What differs from the web:

- A table stays a list of records, one card row per row, not a grid of columns.
- A chart reads a value on a press or through VoiceOver and TalkBack; there is no hover.
- On a phone only the order and height of widgets change.
