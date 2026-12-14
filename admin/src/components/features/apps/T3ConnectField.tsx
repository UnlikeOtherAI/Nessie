import type { T3Computer } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/** Accept the value copied by T3's Copy MCP URL as well as a bare host.
 * Leave anything else intact for the ordinary host validator to reject. */
export const t3HostInput = (value: string): string =>
  /^https:\/\/([a-z0-9.-]+)(?:\/mcp)?\/?$/iu.exec(value.trim())?.[1]?.toLowerCase() ?? value

export const T3ComputerPicker = ({ computers, selectedId, onSelect }: {
  computers: T3Computer[]
  selectedId?: string
  onSelect: (id: string) => void
}) => {
  const { t } = useTranslation('dev')
  if (!computers.length) return null
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium">{t('t3.columns.runsOn')}</span>
      <div className="flex flex-wrap gap-2">
        {computers.map(machine => (
          <button key={machine.id} aria-pressed={machine.id === selectedId}
            className="admin-button admin-button-secondary min-h-11 max-w-full aria-pressed:border-[color:var(--accent)]"
            onClick={() => onSelect(machine.id)} title={machine.t3ConnectHost} type="button">
            <span className="truncate">{machine.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
