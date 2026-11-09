import { AddComputerDialog } from './AddComputerDialog'
import type { ComputersShell, DownloadsManifest } from './computers-home-model'
import { useAddComputer } from './useAddComputer'

type AddComputerProps = {
  /** The code a link from the computer brought (`?create=1&code=`), looked up as the dialog opens. */
  initialCode?: string
  manifest: DownloadsManifest
  nessieAddress: string
  onClose: () => void
  /** The computer was added: open it, on its Agents tab when the person asked to choose agents. */
  onFinished: (executorId: string, destination: 'agents' | 'computer') => void
  open: boolean
  shell: ComputersShell
  teamName: string
}

/** The Add a computer dialog over the pairing and sharing API; each opening starts afresh. */
export const AddComputer = (props: AddComputerProps) => (props.open ? <AddComputerSession {...props} /> : null)

const AddComputerSession = ({
  initialCode, manifest, nessieAddress, onClose, onFinished, shell, teamName,
}: AddComputerProps) => {
  const flow = useAddComputer(nessieAddress)
  return (
    <AddComputerDialog
      connection={flow.connection}
      found={flow.found}
      {...(initialCode ? { initialCode } : {})}
      manifest={manifest}
      nessieAddress={nessieAddress}
      onClose={onClose}
      onConnect={flow.connectFound}
      {...(shell.kind === 'desktop' ? { onConnectThisComputer: flow.connectThisComputer } : {})}
      onFinished={(destination) => {
        if (flow.executorId) onFinished(flow.executorId, destination)
      }}
      onKeepWaiting={flow.keepWaiting}
      onLookUpCode={flow.lookUpCode}
      onOtherCode={flow.forgetFound}
      onShare={flow.share}
      open
      shell={shell}
      teamName={teamName}
      users={flow.users}
    />
  )
}
