/**
 * A chart's numbers as a table nobody sees: what a screen reader reads, and a
 * page tool too, in place of a picture whose numbers only a pointer's hover
 * shows. Each row is one point of the chart, headed by what it is; the
 * caption names the chart, as its section title does.
 *
 * It sits inside the chart's own `relative` box: positioned against the page
 * instead, a chart far down a scrolling screen made the whole document taller.
 */
export const ChartDataTable = ({ caption, columns, rows }: {
  caption: string
  /** The heading of the row names, then of each value. */
  columns: readonly string[]
  rows: ReadonlyArray<{ key: string; label: string; values: readonly string[] }>
}) => (
  <table className="sr-only">
    <caption>{caption}</caption>
    <thead>
      <tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((row) => (
        <tr key={row.key}>
          <th scope="row">{row.label}</th>
          {row.values.map((value, index) => <td key={columns[index + 1] ?? index}>{value}</td>)}
        </tr>
      ))}
    </tbody>
  </table>
)
