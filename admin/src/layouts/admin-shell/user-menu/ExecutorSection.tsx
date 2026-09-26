import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faChevronRight, faPlus } from '@fortawesome/free-solid-svg-icons'
import type { ExecutorRecordResponse } from '@nessie/schemas'
import { Popover } from '../../../components/overlays/Popover'
import { useExecutors } from '../../../facades/executors/hooks'
import { executorGroupStatus } from '../../../facades/executors/status'

const rowClass = 'flex min-h-10 items-center gap-2 rounded-lg px-2.5 py-2 text-sm '
  + 'text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]'

const StatusDot = ({ executors }: { executors: ExecutorRecordResponse[] }) => {
  const { t } = useTranslation('accountMenu')
  const status = executorGroupStatus(executors)
  const label = status.kind === 'none' ? t('executors.none')
    : status.kind === 'allOnline' ? t('executors.allOnline')
      : status.kind === 'allOffline' ? t('executors.allOffline') : t('executors.someOffline')
  return <span aria-label={label} className="h-2 w-2 shrink-0 rounded-full" role="img"
    style={{ backgroundColor: `var(${status.token})` }} />
}

/** The label navigates; its separate disclosure control opens the machine list. */
export const ExecutorMenuGroup = ({
  executors, kind, onClose,
}: {
  executors: ExecutorRecordResponse[]
  kind: 'personal' | 'team'
  onClose: () => void
}) => {
  const { t } = useTranslation('accountMenu')
  const statusLabels = {
    pending_pairing: t('executors.status.pendingPairing'),
    online: t('executors.status.online'),
    offline: t('executors.status.offline'),
    paused: t('executors.status.paused'),
    draining: t('executors.status.draining'),
    revoked: t('executors.status.revoked'),
    error: t('executors.status.error'),
  }
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const title = kind === 'personal' ? t('executors.personal') : t('executors.team')
  const addLabel = kind === 'personal' ? t('executors.addPersonal') : t('executors.addTeam')
  if (executors.length === 0) return (
    <Link className={rowClass} onClick={onClose} role="menuitem" to={`/agents/executors?create=${kind}`}>
      <StatusDot executors={executors} /><span className="flex-1">{addLabel}</span>
      <FontAwesomeIcon className="h-3 w-3 text-[color:var(--tx3)]" icon={faPlus} />
    </Link>
  )
  return (
    <>
      <div className="flex items-center" ref={anchor}>
        <Link aria-label={title} className={`${rowClass} min-w-0 flex-1`} onClick={onClose} role="menuitem" to="/agents/executors">
          <StatusDot executors={executors} /><span>{title}</span>
        </Link>
        <button aria-controls={open ? id : undefined} aria-expanded={open} aria-haspopup="menu"
          aria-label={kind === 'personal' ? t('executors.showPersonal') : t('executors.showTeam')}
          className={`${rowClass} justify-center`}
          onClick={() => setOpen((value) => !value)} ref={trigger} type="button">
          <FontAwesomeIcon className="h-3 w-3" icon={faChevronRight} />
        </button>
      </div>
      <Popover anchorRef={anchor} id={id} label={title}
        className="w-64 overflow-y-auto rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-1.5 shadow-xl"
        onClose={() => setOpen(false)} open={open} placement="right" returnFocusRef={trigger} role="menu">
        {executors.map((executor) => (
          <Link className={rowClass} key={executor.id} onClick={() => { setOpen(false); onClose() }}
            role="menuitem" to={`/agents/executors/${executor.id}`}>
            <StatusDot executors={[executor]} />
            <span className="min-w-0 flex-1 truncate">{executor.label}</span>
            <span className="text-xs text-[color:var(--tx3)]">{statusLabels[executor.status]}</span>
          </Link>
        ))}
      </Popover>
    </>
  )
}

export const ExecutorSection = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('accountMenu')
  const inventory = useExecutors()
  if (inventory.isPending) return <p className="px-2.5 py-2 text-sm text-[color:var(--tx3)]">{t('executors.loading')}</p>
  if (inventory.isError) return (
    <Link className={rowClass} onClick={onClose} role="menuitem" to="/agents/executors">{t('executors.unavailable')}</Link>
  )
  return <>
    <ExecutorMenuGroup executors={inventory.data.filter((executor) => !executor.sharedWithTeam && executor.scope.kind === 'private')}
      kind="personal" onClose={onClose} />
    <ExecutorMenuGroup executors={inventory.data.filter((executor) => executor.sharedWithTeam || executor.scope.kind !== 'private')}
      kind="team" onClose={onClose} />
  </>
}
