import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { useAgents } from '../../facades/agents/hooks'
import { useDeleteAgent } from '../../facades/agents/mutations'
import { useNessieRecruits } from '../../facades/recruits/hooks'
import type { AgentRecord } from '../../lib/api-client'
import { useAuthSession } from '../../providers/auth-session-context'
import { useAssistantChat } from '../chat/useAssistantChat'
import { FamilyButton, HelperPortrait } from '../shell'
import { helperCopy, isFamilyRecruitKey, type FamilyRecruitKey } from './helper-copy'
import { HelperAccess } from './HelperAccess'
import { HelperCard } from './HelperCard'
import { HelperEmails } from './HelperEmails'
import { HelperRenameDialog } from './HelperRenameDialog'
import { useHelperChat } from './useHelperChat'

type FamilyHelper = { agent: AgentRecord; recruitKey: FamilyRecruitKey | null }

export const YourHelpers = ({ helpers, parent }: { helpers: readonly FamilyHelper[]; parent: boolean }) => {
  const { t } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const { token } = useAuthSession()
  const chat = useHelperChat()
  const assistant = useAssistantChat()
  const remove = useDeleteAgent()
  const [renaming, setRenaming] = useState<AgentRecord | null>(null)
  const [removing, setRemoving] = useState<AgentRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nessieName = shellT('helpers.nessie')

  const openNessie = () => {
    setError(null)
    if (!assistant.ready) return
    assistant.open().catch(() => setError(t('card.chatFailed', { name: nessieName })))
  }
  const openHelper = (agent: AgentRecord) => {
    setError(null)
    chat.open(agent.id, () => setError(t('card.chatFailed', { name: agent.name })))
  }

  const chatButton = (name: string, onClick: () => void, testId: string, ready = true) => (
    <FamilyButton aria-label={t('card.chatWith', { name })} data-testid={testId}
      disabled={!ready || chat.isPending || assistant.pending} onClick={onClick}>
      {t('card.chat')}
    </FamilyButton>
  )

  return (
    <>
      {error ? <p className="family-helpers-error" role="alert">{error}</p> : null}
      <ul className="family-helper-grid" aria-label={t('tabs.mine')}>
        <HelperCard
          actions={chatButton(nessieName, openNessie, 'family-helper-chat-nessie', assistant.ready)}
          job={t('nessie.job')}
          name={nessieName}
          portrait={<HelperPortrait helper="nessie" label={nessieName} size={72} />}
          testId="family-helper-nessie"
        />
        {helpers.map(({ agent, recruitKey }) => (
          <HelperCard
            actions={<>
              {chatButton(agent.name, () => openHelper(agent), `family-helper-chat-${agent.id}`)}
              {parent ? <>
                <FamilyButton aria-label={t('card.renameNamed', { name: agent.name })}
                  data-testid={`family-helper-rename-${agent.id}`} onClick={() => setRenaming(agent)} tone="quiet">
                  {t('card.rename')}
                </FamilyButton>
                <FamilyButton aria-label={t('card.removeNamed', { name: agent.name })}
                  data-testid={`family-helper-remove-${agent.id}`} onClick={() => setRemoving(agent)} tone="quiet">
                  {t('card.remove')}
                </FamilyButton>
              </> : null}
            </>}
            extra={<>
              {recruitKey ? <HelperAccess agentId={agent.id} name={agent.name} /> : null}
              <HelperEmails agentId={agent.id} name={agent.name} />
            </>}
            job={recruitKey ? helperCopy(recruitKey, t).job : agent.role}
            key={agent.id}
            name={agent.name}
            portrait={<AgentAvatar agent={agent} size={72} token={token} />}
            testId={`family-helper-${recruitKey ?? agent.id}`}
          />
        ))}
      </ul>
      <HelperRenameDialog helper={renaming} onClose={() => setRenaming(null)} />
      <ConfirmMutationDialog
        body={removing ? <p>{t('remove.body', { name: removing.name })}</p> : null}
        cancelLabel={t('remove.cancel')}
        confirmLabel={t('remove.confirm')}
        errorFallback={t('remove.failed', { name: removing?.name ?? '' })}
        mutation={remove}
        onClose={() => setRemoving(null)}
        open={removing !== null}
        stackActionsOnPhone
        title={removing ? t('remove.title', { name: removing.name }) : ''}
        variables={removing ? removing.id : null}
      />
    </>
  )
}

export const useFamilyHelpers = () => {
  const agents = useAgents()
  const recruits = useNessieRecruits()
  const byAgent = new Map((recruits.data?.recruits ?? []).flatMap((recruit) =>
    recruit.hiredAgentId && isFamilyRecruitKey(recruit.key) ? [[recruit.hiredAgentId, recruit.key] as const] : []))
  const helpers: FamilyHelper[] = (agents.data ?? [])
    .filter((agent) => !agent.systemManaged && agent.agentKind !== 'personal_assistant')
    .map((agent) => ({ agent, recruitKey: byAgent.get(agent.id) ?? null }))
  return { agents, helpers, recruits }
}
