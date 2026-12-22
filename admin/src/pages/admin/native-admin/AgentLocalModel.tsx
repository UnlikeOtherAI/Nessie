import { CHATGPT_MANAGE_USAGE_URL } from '@nessie/schemas'
import { useLocalModelNotice } from '../../../components/features/local-inference/LocalModelNotice'
import { needsLocalContext, useLocalModelContext } from '../../../components/features/local-inference/LocalModelContextField'
import { localCliWordValues } from '../../../components/features/local-inference/local-cli-words'
import type { AgentModelOption } from '../../../lib/api-client'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { computerPath, computerPeoplePath } from '../../../navigation/computers'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { textField } from './AdminFields'

type LocalProps = {
  option: AgentModelOption; teamAgent: boolean; onEntered?: (option: AgentModelOption) => void
  frame: AccountFrame; footer: AdminItem[]
}

export function AgentLocalModel({ option, teamAgent, onEntered, frame, footer }: LocalProps) {
  const { t, host, computer, shareName, personalPlan, warning } = useLocalModelNotice(option)
  const open = useOpenRoute()
  const items = [...frame.items]
  if (personalPlan) {
    items.push({ id: 'plan-disclosure', kind: 'notice', label: t('localInference.personalPlanDisclosure') },
    { id: 'plan', kind: 'row', label: t('localInference.manageChatgptUsage'),
      detail: t('localInference.usingChatgptPlan'), run: () => void openExternalUrl(CHATGPT_MANAGE_USAGE_URL) })
    const id = host?.executorId
    if (id) items.push({ id: 'computer', kind: 'row', label: host.displayLabel, run: () => void open(computerPath(id)) })
  } else if (option.localCliEngine) {
    items.push({ id: 'cli-disclosure', kind: 'notice', label: option.teamCodex
      ? t('localInference.teamShare.codex', { computer })
      : t('localInference.cli.disclosure', localCliWordValues(option.localCliEngine, computer)) })
  } else if (teamAgent && host?.executorId) {
    const id = host.executorId
    items.push({ id: 'sharing', kind: 'notice', label: t(host.sharedWithTeam
      ? 'localInference.teamShare.shared' : 'localInference.teamShare.notShared', { computer: shareName }) })
    if (!host.sharedWithTeam) items.push({ id: 'share', kind: 'row',
      label: t('localInference.teamShare.share', { computer: shareName }), run: () => void open(computerPeoplePath(id)) })
  }
  if (warning) items.push({ id: 'model-warning', kind: 'notice', tone: 'warning', label: warning })
  if (onEntered && needsLocalContext(option)) return <Context key={option.localInferenceHostId + '/' + option.model}
    option={option} onEntered={onEntered} frame={{ ...frame, items }} footer={footer} />
  return <AdminContent {...frame} items={[...items, ...footer]} />
}

function Context({ option, frame, footer, onEntered }: Omit<LocalProps, 'teamAgent' | 'onEntered'> & {
  onEntered: (option: AgentModelOption) => void
}) {
  const { t, enter, entered, editing, change, value, setValue, valid, save, failed } =
    useLocalModelContext(option, onEntered)
  const items = [...frame.items]
  if (entered !== undefined && !editing) items.push({ id: 'tokens', kind: 'row',
    label: t('localInference.context.change'), detail: t('localInference.context.entered',
      { tokens: entered.toLocaleString() }), run: change })
  else {
    items.push({ id: 'token-warning', kind: 'notice', tone: 'warning',
      label: t(entered === undefined ? 'localInference.context.missing' : 'localInference.context.edit') },
    textField('tokens-edit', t('localInference.context.label'), value, setValue, { placeholder: '32768',
      disabled: enter.isPending, error: value && !valid ? t('localInference.context.invalid') : undefined }))
    if (failed) items.push({ id: 'token-error', kind: 'notice', tone: 'danger', label: t('localInference.context.failed') })
    items.push({ id: 'token-save', kind: 'button', label: t('localInference.context.save'),
      disabled: !valid || !option.localInferenceHostId || enter.isPending, run: save })
  }
  return <AdminContent {...frame} items={[...items, ...footer]} />
}
