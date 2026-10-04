import { SessionDebugIcon } from './SessionDebugDialog'

export const SessionDebugButton = ({ label, open, onClick }: {
  label: string; open: boolean; onClick: () => void
}) => <button type="button" aria-label={label} title={label} aria-expanded={open} aria-haspopup="dialog"
  className="fixed z-[var(--layer-card)] flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] shadow-lg hover:bg-[var(--overlay-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
  style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
    right: 'calc(env(safe-area-inset-right, 0px) + 1rem)' }} onClick={onClick}>
  <SessionDebugIcon />
</button>
