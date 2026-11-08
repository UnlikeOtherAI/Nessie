import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import type { ReportChartData } from './report-chart'

const colours = ['var(--accent)', 'var(--tx2)', 'var(--success)', 'var(--warning)']
/** Same responsive Recharts/token pattern as the existing dashboard charts. Tables retain exact values. */
export const FinanceReportChart = ({ chart }: { chart: ReportChartData }) => {
  const { t } = useTranslation('finance')
  if (!chart.points.length) return <p>{t(chart.emptyKey ?? 'reports.noData')}</p>
  return <div className="grid min-w-0 gap-5">{[...new Set(chart.points.map(point => point.currency))].map(currency => {
    const points = chart.points.filter(point => point.currency === currency)
    const series = [...new Set(points.map(point => point.series))]
    const rows = [...new Set(points.map(point => point.label))].map(label => ({ label,
      ...Object.fromEntries(series.map((name, index) => [`s${index}`,
        points.filter(point => point.label === label && point.series === name)
          .reduce((sum, point) => sum + point.value, 0)])) }))
    const format = (value: number) => currency ? new Intl.NumberFormat('en-GB', { style: 'currency', currency,
      maximumFractionDigits: 3 }).format(value) : String(value)
    const pie = chart.kind === 'Pie'
    const seriesName = (name: string) => chart.showSeriesLegend === false ? chart.seriesLabel ?? chart.title : name
    const pieRows = points.filter(point => point.value > 0).map(point => ({
      name: chart.showSeriesLegend === false ? point.label : `${point.label} · ${point.series}`,
      value: point.value }))
    const shared = <><CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
      <XAxis dataKey="label" tick={{ fill: 'var(--tx2)', fontSize: 12 }} hide={rows.length > 8} />
      <YAxis width={64} allowDecimals={Boolean(currency)} tick={{ fill: 'var(--tx2)', fontSize: 12 }} />
      <Tooltip formatter={value => format(Number(value))} contentStyle={{ background: 'var(--main)', color: 'var(--tx)' }} />
      {chart.showSeriesLegend !== false ? <Legend /> : null}</>
    return <figure className="min-w-0" key={currency} aria-label={`${chart.title} · ${currency}`}>
      <figcaption className="mb-2 text-sm font-medium">{chart.title} · {currency || t('reports.count')}</figcaption>
      <div className="h-72 min-w-0"><ResponsiveContainer width="100%" height="100%">
        {pie ? <PieChart><Pie data={pieRows} dataKey="value" nameKey="name" isAnimationActive={false}>
          {pieRows.map((point, index) => <Cell key={`${point.name}-${index}`} fill={colours[index % colours.length]} />)}
        </Pie><Tooltip formatter={value => format(Number(value))} />
          <Legend wrapperStyle={{ fontSize: 12, lineHeight: '18px' }} /></PieChart>
          : chart.kind === 'Line' ? <LineChart data={rows}>{shared}{series.map((name, index) => <Line
            key={name} dataKey={`s${index}`} name={seriesName(name)} stroke={colours[index % colours.length]}
            isAnimationActive={false} />)}</LineChart>
          : <BarChart data={rows}>{shared}{series.map((name, index) => <Bar key={name} dataKey={`s${index}`}
            name={seriesName(name)} fill={colours[index % colours.length]} isAnimationActive={false} />)}</BarChart>}
      </ResponsiveContainer></div>
      {pie && points.some(point => point.value <= 0) ? <p className="text-sm">{t('reports.pieExclusion')}</p> : null}
    </figure>
  })}</div>
}
