import { Icon } from '../../primitives/icons'

export type MailboxProblemPanelAction = { label: string; onPress: () => void }

/**
 * What stands where mail would be while it cannot be read: the reason in one
 * sentence and the button that fixes it, with a second only where a retry is
 * the likelier cure.
 */
export const MailboxProblemPanel = ({ message, primary, secondary }: {
  message: string
  primary: MailboxProblemPanelAction
  secondary?: MailboxProblemPanelAction
}) => (
  <div
    className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-[var(--page-gutter)] py-10 text-center"
    data-testid="mailbox-problem"
    role="status"
  >
    <span className="text-[color:var(--warning-text)]"><Icon name="circleAlert" size="lg" /></span>
    <p className="max-w-sm text-sm text-[color:var(--tx)]">{message}</p>
    <div className="flex flex-wrap justify-center gap-2">
      <button className="admin-button admin-button-primary admin-button-compact" onClick={primary.onPress} type="button">
        {primary.label}
      </button>
      {secondary ? (
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={secondary.onPress} type="button">
          {secondary.label}
        </button>
      ) : null}
    </div>
  </div>
)
