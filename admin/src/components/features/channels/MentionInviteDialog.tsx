import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { Dialog } from '../../shared/Dialog'
import { AgentCardBlocks } from './AgentCardBlocks'
import type { AgentCardChoiceBlock } from './AgentCardChoice'
import type { MentionInviteController, MentionInvitePrompt } from './useMentionInviteGate'

export function mentionAudienceChoice(canInvite: boolean, t: (key: string) => string): AgentCardChoiceBlock {
  const options = [
    { value: 'direct', label: t('child.mentionInvite.direct'), description: t('child.mentionInvite.directDetail') },
    ...(canInvite ? [{ value: 'invite', label: t('child.mentionInvite.invite'),
      description: t('child.mentionInvite.inviteDetail') }] : []),
    { value: 'channel', label: t('child.mentionInvite.channel'), description: t('child.mentionInvite.channelDetail') },
  ]
  return { type: 'choice', mode: 'single', key: 'audience', label: t('child.mentionInvite.question'),
    allowOwnAnswer: false, options }
}

const noop = () => {}

export function MentionInviteDialogBody({ controller, prompt }: {
  controller: MentionInviteController; prompt: MentionInvitePrompt
}) {
  const { t, i18n } = useTranslation('channels')
  const bodyRef = useRef<HTMLDivElement>(null)
  const names = new Intl.ListFormat(i18n.language).format(prompt.outsiders.map(p => userDisplayLabel(p.displayName)))
  const choice = mentionAudienceChoice(prompt.canInvite, t)
  const subtitle = [t('child.mentionInvite.membership', { names, channel: prompt.channelLabel }),
    ...(prompt.announcement ? [t('child.mentionInvite.announcement')] : [])].join(' ')
  return <AgentCardBlocks agentName="" blocks={[choice]} disabled={controller.pending} settled={false}
    quickChoiceKey={choice.key} values={{}} ownAnswers={{}} providedSecretKeys={[]} secrets={{}}
    onSecretChange={noop} onChoiceChange={noop} onValueChange={noop}
    onQuickAnswer={(_, answer) => {
      const action = answer.values[0]
      if (action === 'direct' || action === 'invite' || action === 'channel') controller.onChoose(action)
    }}
    host={{ cardId: prompt.surfaceId, bodyRef, brand: null, review: null, signIn: null,
      error: <p role="alert">{controller.error}</p>,
      frame: { title: choice.label, subtitle, announceReceipt: false,
        brand: false, signIn: false, error: !!controller.error, review: false, portrait: false,
        buttons: [{ key: 'cancel', command: 'respond', label: t('child.mentionInvite.cancel'),
          style: 'secondary', disabled: controller.pending }] },
      onPress: key => { if (key === 'cancel') controller.onCancel() }, onOpenComputer: noop }}
  />
}

export function MentionInviteDialog({ controller }: { controller: MentionInviteController }) {
  const { t } = useTranslation('channels')
  if (!controller.prompt) return null
  return <Dialog open dismissDisabled={controller.pending} onClose={controller.onCancel}
    title={t('child.mentionInvite.title')}>
    <MentionInviteDialogBody controller={controller} prompt={controller.prompt} />
  </Dialog>
}
