import { Trans } from 'react-i18next'

/**
 * "Scout is updating this table · See what changed", above the grid while an
 * agent's writes are arriving; See what changed opens History.
 * docs/plans/2026-11-17-team-databases/interface.md → "Live changes"
 */
export const TableAgentLine = ({ name, onOpenHistory }: { name: string | null; onOpenHistory: () => void }) => {
  if (!name) return null
  return (
    <p aria-live="polite" className="flex flex-wrap items-center gap-x-1 rounded-[var(--radius-sm)]
      bg-[color:var(--accent-soft)] px-3 py-2 text-sm text-[color:var(--tx)]" data-testid="table-agent-line"
      role="status">
      <Trans components={{ button: <button className="min-h-11 font-medium text-[color:var(--lnk)] hover:underline
        sm:min-h-0" onClick={onOpenHistory} type="button" /> }}
        i18nKey="live.agentLine" ns="tablesQuery" values={{ name }} />
    </p>
  )
}
