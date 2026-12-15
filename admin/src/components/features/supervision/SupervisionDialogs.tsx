import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { SupervisedConversationsReader, type SupervisedMember } from './SupervisedConversationsReader'
import { SupervisionPanel } from './SupervisionPanel'
import { MemberAgentRulesPanels } from '../member-rules/MemberAgentRulesPanels'
import { useSupervisionCopy } from './supervision-copy'

/**
 * The work doorway's two dialogs (docs/standards/member-supervision.md): the
 * Supervision panel with Guidance, Hours and Agents they may use beside it
 * (docs/standards/member-agent-rules.md), for a roster whose rows open no member dialog
 * (an install without a sign-in provider), and the reader. Opening the reader
 * closes whatever it was opened from, so a dialog never sits on a dialog.
 */

/** The reader, full size: the conversations beside the chosen one at a desk, one after the other on a phone. */
export const SupervisedConversationsDialog = ({ member, onClose }: {
  member: SupervisedMember | null
  onClose: () => void
}) => {
  const { copy } = useSupervisionCopy()
  return (
    <Dialog
      onClose={onClose}
      open={member !== null}
      size="full"
      title={member ? copy('reader.title', { name: member.name }) : ''}
    >
      {member ? <SupervisedConversationsReader member={member} /> : null}
    </Dialog>
  )
}

/** One person's Supervision panel, and the reader it opens. */
export const MemberSupervisionDialogs = ({ member, open, onClose }: {
  member: SupervisedMember
  open: boolean
  onClose: () => void
}) => {
  const { t } = useTranslation('settings')
  const [reading, setReading] = useState(false)
  return (
    <>
      <Dialog onClose={onClose} open={open && !reading} title={member.name}>
        <div className="space-y-4">
          <SupervisionPanel name={member.name} onReadConversations={() => setReading(true)} userId={member.userId} />
          <MemberAgentRulesPanels member={member} />
          <FormActions>
            <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
              {t('members.details.close')}
            </button>
          </FormActions>
        </div>
      </Dialog>
      <SupervisedConversationsDialog
        member={open && reading ? member : null}
        onClose={() => { setReading(false); onClose() }}
      />
    </>
  )
}
