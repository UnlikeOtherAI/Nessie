import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { CopyAddress } from './CopyAddress'

type ConnectItRowProps = {
  heading: string
  nessieAddress: string
  onAddComputer: () => void
}

/** What to do once the app is on the machine: the same words on every install surface. */
export const ConnectItRow = ({ heading, nessieAddress, onAddComputer }: ConnectItRowProps) => (
  <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[color:var(--sep)] pt-5">
    <div className="grid max-w-xl gap-1.5">
      <SectionLabel as="div" size="sm">{heading}</SectionLabel>
      <p className="text-sm text-[color:var(--tx2)]">
        Open Nessie Computer on that machine and choose <strong className="text-[color:var(--tx)]">Add team</strong>.
        When it asks for Nessie’s web address, enter <CopyAddress address={nessieAddress} />. It then shows an
        eight-digit code: press Add a computer here and type the code in.
      </p>
    </div>
    <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onAddComputer} type="button">
      <Icon name="plus" size="sm" />
      Add a computer
    </button>
  </div>
)
