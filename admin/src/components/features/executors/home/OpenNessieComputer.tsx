import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

/** Whether connection instructions need an enterprise server address. */
export const usesCustomNessieServer = (address: string): boolean => {
  try {
    const hostname = new URL(address).hostname.toLowerCase().replace(/\.$/, '')
    return hostname !== 'nessie.works' && !hostname.endsWith('.nessie.works')
  } catch {
    return false
  }
}

/** The window's sections a link may open (`nessie-computer://open?section=`). */
export type NessieComputerSection = 'access' | 'ai' | 'documents' | 'overview' | 'settings'

/**
 * A link into Nessie Computer on this device: one of its sections, for one
 * team when the computer is known (the team's id there is this computer's id
 * here), or its Add another team dialog. Links only navigate; they never change
 * anything on the computer.
 */
export const nessieComputerLink = (
  target: { connect: true } | { executorId?: string; section: NessieComputerSection },
): string =>
  'connect' in target
    ? 'nessie-computer://connect'
    : `nessie-computer://open?section=${target.section}${target.executorId
      ? `&team=${encodeURIComponent(target.executorId)}` : ''}`

/**
 * "Open Nessie Computer": where Nessie sends a person to the computer, the
 * button that takes them there. It opens the app only on a device that has
 * it, which is the device the sentence beside it asks them to be at.
 */
export const OpenNessieComputer = ({ label, ...target }: Parameters<typeof nessieComputerLink>[0] & {
  /** Said instead of "Open Nessie Computer" where the sentence beside it is about another machine. */
  label?: string
}) => {
  const { t } = useTranslation('computersHome')
  return (
    <a className="admin-button admin-button-secondary inline-flex items-center gap-1.5 self-start"
      data-open-nessie-computer href={nessieComputerLink(target)}>
      <Icon name="arrowUpRight" size="sm" />
      {label ?? t('openApp')}
    </a>
  )
}
