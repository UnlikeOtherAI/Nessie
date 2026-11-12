# Dashboard widgets

How a dashboard widget is drawn. The widget contract an author writes against
is `packages/schemas/src/dashboards.ts`; the authoring guide is
[Dashboard Designer](../dashboard-designer.md). Colour tokens and shared
primitives follow [the design system](design-system.md).

The server and fixture renderers share the result computation in
`packages/schemas/src/dashboard-result.ts`. Production responses contain only
published values, selected rows and the aggregates needed by the existing UI;
see [result/source separation](../testing/dashboard-result-separation.md).

One card frame (`WidgetFrame`) and one renderer per widget kind draw every
dashboard widget on every surface: the dashboard page, the scaled preview in a
conversation and an embedded widget. A second card or a per-surface chart is a
defect.

**The card adapts; it never clips.** `.dashboard-widget` is a size container.
The grid decides its box and the card decides what the box has room for. The
body — the number, the plot, the rows — is the last thing to give way: the
caption goes first, then the freshness wording (its dot stays), then a number
card's sparkline, then its detail line. Thresholds are container queries in
`styles.css`, measured on the card's content box. A widget kind's minimum size
in `DASHBOARD_WIDGET_SIZES` must therefore still show its headline content.

**Freshness is the frame's.** Every card says how old its data is in its
header, and no renderer or author can remove it. The title outranks the
wording when both cannot fit.

**Colour.** Series take `--chart-1` … `--chart-8` in that fixed order
(`seriesColor`), stepped with `light-dark()` so a series keeps its hue in every
theme. The order is what keeps neighbouring series apart for colour-blind
readers, so it is never cycled or reordered: a ring with more slices than
colours folds its tail into a neutral "Other" (`--chart-other`). Status tones
(`--danger`, `--warning`, `--executing`, `--info`) say something about state
and are never used as "series four". `--accent` is a fill token the dark themes
keep too dark for a line, so a single mark with no state to report draws in
`--chart-1` (`markColor`). A chart with one series takes its widget's tone the
same way: crashes can be drawn in the danger tone, and a neutral series stays
`--chart-1`. Text — values, labels, legends, ticks — wears text tokens, never a
series colour.

**Marks.** Lines are 2 px. A bar is at most 24 px thick with a 4 px rounded
data end, square at the baseline. An area is a wash under its line. Gridlines
are solid hairlines in `--sep`; nothing is dashed. Points and ring slices are
separated by a 2 px ring in `--panel`, not a drawn border. One series has no
legend, because the card's title already names it; two or more always have
one, whatever the author set. Every tick of one axis is written the same way
(`axisTicks`).

**Numbers.** A number card's value uses proportional figures and takes its size
from the card. Table columns and axis ticks use tabular figures. Numbers in a
table line up on the right.

**Tables.** A table fits its card: short columns keep the width their content
needs and prose columns share the rest and truncate. Narrower than its floor,
the table scrolls sideways rather than crushing every column.

**Grid.** Twelve columns from a 900 px canvas, eight from 600 px, four below.
A row is 32 px with a 12 px gap. The grid adds no edge of its own, so widgets
line up with the notes above them.

Verify a change with the local headless
[`test:e2e:dashboard-visuals`](../testing/dashboard-designer-e2e.md#widget-visuals)
journey and look at its pictures.
