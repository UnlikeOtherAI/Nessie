import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { chartIntervalOptions, chartPeriods, type DashboardWidgetProjection } from '@nessie/schemas'
import { EvidenceQuestion, type InvestigationPlace } from '../channels/EvidenceQuestion'

export const ChartPeriodQuestion = ({ embedId, projection, place }: {
  embedId: string; projection: DashboardWidgetProjection; place: InvestigationPlace
}) => {
  const { t } = useTranslation('channels')
  const [key, setKey] = useState('')
  const [endKey, setEndKey] = useState('')
  const periods = chartPeriods(projection)
  const fetchedAt = projection.dataset?.fetchedAt
  if (!periods.length || !fetchedAt) return null
  const point = periods.find(row => JSON.stringify(row.period) === key)
  const endOptions = point ? chartIntervalOptions(periods, point.period) : []
  const end = endOptions.find(row => JSON.stringify(row.period) === endKey)
  return <div>
    <select aria-label={t('child.investigate.period')} className="admin-input" value={point ? key : ''}
      onChange={event => { setKey(event.target.value); setEndKey('') }}>
      <option value="">{t('child.investigate.period')}</option>
      {periods.map(({ period }) =>
        <option value={JSON.stringify(period)} key={JSON.stringify(period)}>{period}</option>)}
    </select>
    {point && endOptions.length > 1 && <label className="text-xs">{t('child.investigate.through')}
      <select className="admin-input" value={end ? endKey : key} onChange={event => setEndKey(event.target.value)}>
        {endOptions.map(({ period }) =>
          <option value={JSON.stringify(period)} key={JSON.stringify(period)}>{period}</option>)}
      </select>
    </label>}
    {point && <EvidenceQuestion key={JSON.stringify([key, endKey])} place={place} selection={{
      kind: 'chart', messageId: place.messageId, embedId, fetchedAt, period: point.period,
      ...(end && end.period !== point.period ? { endPeriod: end.period } : {}),
    }} />}
  </div>
}
