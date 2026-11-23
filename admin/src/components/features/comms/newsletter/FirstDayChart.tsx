import { useTranslation } from 'react-i18next'
import type { NewsletterCampaignReport } from '@nessie/schemas'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { ChartDataTable } from '../../../shared/ChartDataTable'

const axisStyle = { fill: 'var(--tx3)', fontSize: 11 } as const

type Point = { clicks: number; hour: number; opens: number }

const HourTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload?: Point }> }) => {
  const { t } = useTranslation('commsNewsletter')
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-1.5 text-xs text-[color:var(--tx)] shadow">
      <div className="text-[color:var(--tx3)]">{t('report.hourAfter', { count: point.hour })}</div>
      <div>{t('report.opensCount', { count: point.opens })} · {t('report.clicksCount', { count: point.clicks })}</div>
    </div>
  )
}

/**
 * Opens and clicks in the first 24 hours, hour by hour: the shape says when
 * people read the email, which is when the next one should go out.
 */
export const FirstDayChart = ({ firstDay }: { firstDay: NewsletterCampaignReport['firstDay'] }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div className="relative grid gap-2">
      <ChartDataTable
        caption={t('report.firstDay')}
        columns={[t('report.afterSending'), t('report.opens'), t('report.clicks')]}
        rows={firstDay.map((point) => ({
          key: String(point.hour), label: t('report.hourAfter', { count: point.hour }),
          values: [t('report.opensCount', { count: point.opens }), t('report.clicksCount', { count: point.clicks })],
        }))}
      />
      <div className="h-48 w-full">
        <ResponsiveContainer height="100%" width="100%">
          <AreaChart data={firstDay} margin={{ bottom: 0, left: 0, right: 8, top: 4 }}>
            <CartesianGrid stroke="var(--sep)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="hour" stroke="var(--sep)" tick={axisStyle} tickFormatter={(value) => t('report.hourTick', { count: Number(value) })}
              tickLine={false} ticks={[0, 6, 12, 18, 23]} />
            <YAxis allowDecimals={false} stroke="var(--sep)" tick={axisStyle} tickLine={false} width={36} />
            <Tooltip content={<HourTooltip />} cursor={{ stroke: 'var(--overlay)' }} />
            <Area dataKey="opens" fill="var(--accent-soft)" isAnimationActive={false} name={t('report.opens')}
              stroke="var(--accent)" strokeWidth={2} type="monotone" />
            <Area dataKey="clicks" fill="var(--success-soft)" isAnimationActive={false} name={t('report.clicks')}
              stroke="var(--success-text)" strokeWidth={2} type="monotone" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className="flex gap-4 text-xs text-[color:var(--tx3)]">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[color:var(--accent)]" />{t('report.opens')}</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[color:var(--success-text)]" />{t('report.clicks')}</span>
      </div>
    </div>
  )
}
