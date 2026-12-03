import { useTranslation } from 'react-i18next'
import { useRunStartedBy } from '../../../facades/runs/useRunStartedBy'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

export const TriggerSourceLink = ({ triggerId, label, onOpen }: {
  triggerId: string
  label: string
  onOpen?: () => void
}) => {
  const openRoute = useOpenRoute()
  return (
    <button className="underline" type="button" onClick={() => {
      onOpen?.()
      void openRoute(triggerUrl(triggerId))
    }}>
      {label}
    </button>
  )
}

export const RunStartedBy = ({ runId, onOpen }: { runId: string; onOpen?: () => void }) => {
  const { t } = useTranslation('channels')
  const { t: triggerText } = useTranslation('triggers')
  const query = useRunStartedBy(runId)
  if (query.isFetching || query.isError || !query.data?.length) return null
  const triggers = new Map(query.data.map(({ triggerId, name, privateManualStart }) => [
    triggerId, privateManualStart ? triggerText('detail.privateManualStart') : name || t('child.thoughtProcess.trigger'),
  ]))
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-2 text-sm text-[color:var(--tx2)]">
      <span>{t('child.thoughtProcess.startedBy')}</span>
      <ul className="flex flex-wrap gap-x-2">
        {[...triggers].map(([triggerId, name]) => (
          <li key={triggerId}>
            <TriggerSourceLink triggerId={triggerId} label={name} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </div>
  )
}
