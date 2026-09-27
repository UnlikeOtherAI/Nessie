import { Dialog } from '../../shared/Dialog'
import { CheckAccess } from './CheckAccess'

/**
 * Check access as a dialog, for a doorway that has no room for it inline —
 * an agent's Access tab opens it with the agent chosen and asks which
 * account. The same component an account's page renders inline.
 */
export const CheckAccessDialog = ({
  agentId,
  onClose,
  open,
}: {
  agentId: string
  onClose: () => void
  open: boolean
}) => (
  <Dialog
    description="Pick an account and where the agent is asked from, and see each step it takes."
    onClose={onClose}
    open={open}
    size="lg"
    title="Check access"
  >
    <div className="p-4">{open ? <CheckAccess agentId={agentId} /> : null}</div>
  </Dialog>
)
