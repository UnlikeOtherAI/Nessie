import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { shownAgentName, useFamilyAssistantName } from '../../components/shared/assistant-name'
import { FormError } from '../../components/shared/FormActions'
import { Input, Select } from '../../components/shared/FormControls'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useGuidanceLineChanges } from '../../facades/member-rules/hooks'
import { FamilyButton } from '../shell'

/**
 * "Tell Digit how to help Tom" below a chat a parent is reading
 * (`mockups/c-grownups.html`): one house rule for this child and this chat's
 * helper, added to the same list the House rules tab shows, through the same
 * route (`POST /api/people/:userId/guidance`). Nothing is written in the chat.
 * The child's own assistant is called Nessie here, as everywhere in a family.
 */
export const ChatHouseRule = ({ agents, member }: {
  agents: readonly { id: string; name: string; personalAssistant?: boolean }[]
  member: { userId: string; name: string }
}) => {
  const { t } = useTranslation('family-parents')
  const assistantName = useFamilyAssistantName()
  const nameOf = (agent: { name: string; personalAssistant?: boolean }) => shownAgentName(agent, assistantName)
  const { add } = useGuidanceLineChanges({ kind: 'member', userId: member.userId })
  const [text, setText] = useState('')
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState(false)
  const helper = agents.find((agent) => agent.id === agentId) ?? agents[0]

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim()) return
    setError(null)
    setAdded(false)
    try {
      await add.mutateAsync({ text: text.trim(), agentId: helper?.id ?? null })
      setText('')
      setAdded(true)
    } catch (caught) {
      setError(formErrorMessage(caught, t('rule.failed')))
    }
  }

  return (
    <form className="fpar-chat-rule" data-testid="fpar-chat-rule" onSubmit={(event) => void submit(event)}>
      <label className="fpar-legend" htmlFor="fpar-chat-rule-text">
        {t('rule.label', { helper: helper ? nameOf(helper) : t('rule.helpers'), name: member.name })}
      </label>
      <div className="fpar-chat-rule-row">
        {agents.length > 1 ? (
          <Select aria-label={t('rule.forHelper')} onChange={(event) => setAgentId(event.target.value)} value={agentId}>
            {agents.map((agent) => <option key={agent.id} value={agent.id}>{nameOf(agent)}</option>)}
          </Select>
        ) : null}
        <Input id="fpar-chat-rule-text" maxLength={500} onChange={(event) => { setText(event.target.value); setAdded(false) }}
          placeholder={t('rule.placeholder')} value={text} />
        <FamilyButton disabled={add.isPending || !text.trim()} type="submit">{t('rule.add')}</FamilyButton>
      </div>
      {added ? <p className="fpar-muted" role="status">{t('rule.added')}</p> : null}
      <FormError>{error}</FormError>
    </form>
  )
}
