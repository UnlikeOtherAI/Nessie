import { useState } from 'react'
import { usePendingMandatoryActions } from '../../../facades/apps/mandatory-actions'
import { useApp } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import { Dialog } from '../../shared/Dialog'
import { AppConnectDialog } from './AppConnectDialog'
import { AppIcon } from './AppIcon'

/** Mounted inside the authenticated team's query provider, which resets on a team or identity change. */
export function MandatoryActionsDialog() {
  const pending = usePendingMandatoryActions()
  const [selected, setSelected] = useState<string>()
  const [dismissed, setDismissed] = useState(false)
  const [byName, setByName] = useState(false)
  const app = useApp(selected)
  const rows = pending.data ?? []
  const detail = selected && app.data?.id === selected ? app.data : null

  if (detail) return <AppConnectDialog app={detail} open personalOnly onClose={() => {
    setSelected(undefined)
    void pending.refetch()
  }} />
  if (dismissed || !rows.length) return null
  const sorted = byName ? [...rows].sort((a,b) => a.title.localeCompare(b.title)) : rows
  return <Dialog title={appText('mandatory.title')} description={appText('mandatory.intro')} open
    onClose={() => setDismissed(true)}>
    {rows.length > 1 && <label className="mb-3 flex items-center gap-2 text-sm">{appText('mandatory.sort')}
      <select className="admin-select" value={byName ? 'name' : 'priority'} onChange={e => setByName(e.target.value === 'name')}>
        <option value="priority">{appText('mandatory.order')}</option>
        <option value="name">{appText('mandatory.name')}</option>
      </select>
    </label>}
    <ul className="divide-y divide-[color:var(--sep)]">
      {sorted.map(row => <li key={row.kind + ':' + row.targetId} className="flex items-center justify-between gap-3 py-2">
        <span className="flex min-w-0 items-center gap-2">
          <AppIcon displayName={row.title} iconUrl={'/api/v1/integrations/apps/' + encodeURIComponent(row.targetId) + '/icon'} size={24} />
          <span className="truncate">{row.title}</span>
        </span>
        <button type="button" className="admin-button admin-button-primary"
          disabled={selected === row.targetId && app.isFetching} onClick={() => {
            if (selected === row.targetId) void app.refetch()
            else setSelected(row.targetId)
          }}>{appText('app.connect')}</button>
      </li>)}
    </ul>
    {selected && app.isError && <p role="alert">{appText('mandatory.loadError')}</p>}
  </Dialog>
}
