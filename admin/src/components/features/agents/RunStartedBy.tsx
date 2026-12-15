import { useTranslation } from 'react-i18next'
import { useRunStartedBy } from '../../../facades/runs/useRunStartedBy'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { ManagedRunSourceLink, RunSourceLink } from './ManagedRunSourceLink'

export const TriggerSourceLink = ({ triggerId, label, onOpen }: {
  triggerId: string
  label: string
  onOpen?: () => void
}) => {
  return <RunSourceLink href={triggerUrl(triggerId)} label={label} onOpen={onOpen} />
}

export const RunStartedBy = ({ runId, onOpen }: { runId: string; onOpen?: () => void }) => {
  const { t } = useTranslation('channels')
  const { t: triggerText } = useTranslation('triggers')
  const query = useRunStartedBy(runId)
  if (query.isFetching || query.isError || !query.data?.length) return null
  const sources = new Map(query.data.map(entry => [
    'managedSource' in entry ? `${entry.managedSource.kind}:${entry.managedSource.href}` : entry.triggerId,
    entry,
  ] as const))
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-2 text-sm text-[color:var(--tx2)]">
      <span>{t('child.thoughtProcess.startedBy')}</span>
      <ul className="flex flex-wrap gap-x-2">
        {[...sources].map(([key, source]) => (
          <li key={key}>
            {'managedSource' in source ? <ManagedRunSourceLink source={source.managedSource} onOpen={onOpen} />
              : <TriggerSourceLink triggerId={source.triggerId} onOpen={onOpen}
                label={source.privateManualStart ? triggerText('detail.privateManualStart')
                  : source.name || t('child.thoughtProcess.trigger')} />}
          </li>
        ))}
      </ul>
    </div>
  )
}
