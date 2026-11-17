import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { useAgents } from '../../facades/agents/hooks'
import { useDeleteAgent } from '../../facades/agents/mutations'
import { usePersonalAssistant, usePersonalAssistantBootstrap } from '../../facades/personal-assistant/hooks'
import { useNessieRecruits } from '../../facades/recruits/hooks'
import type { AgentRecord } from '../../lib/api-client'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/auth-session-context'
import { FamilyButton, FamilyEmptyState, HelperPortrait } from '../shell'
import { HelperAccess } from './HelperAccess'
import { HelperCard } from './HelperCard'
import { HelperRenameDialog } from './HelperRenameDialog'
import { helperCopy, isFamilyRecruitKey, type FamilyRecruitKey } from './helper-copy'
import { familyConversationPath, useHelperChat } from './useHelperChat'

type FamilyHelper = { agent: AgentRecord; recruitKey: FamilyRecruitKey | null }

/**
 * The person's own Nessie first, then a card per helper the family has: the
 * team's agents this person may see, each named and drawn as the agent itself
 * (a renamed helper keeps its new name). A helper Nessie provides is known by
 * the shelf's `hiredAgentId`, which gives its job and what it has been allowed
 * to do; one the family made shows the role it was given. Chat is everyone's;
 * Rename and Remove are a parent's.
 */
export const YourHelpers = ({ helpers, parent }: { helpers: readonly FamilyHelper[]; parent: boolean }) => {
  const { t } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const { token } = useAuthSession()
  const chat = useHelperChat()
  const navigate = useOpenRoute()
  const assistant = usePersonalAssistant()
  const bootstrap = usePersonalAssistantBootstrap()
  const remove = useDeleteAgent()
  const [renaming, setRenaming] = useState<AgentRecord | null>(null)
  const [removing, setRemoving] = useState<AgentRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nessieName = shellT('helpers.nessie')

  // The assistant's conversation is its home; only an assistant read that found none bootstraps one.
  const openNessie = () => {
    setError(null)
    if (!assistant.isSuccess) return
    const channelId = assistant.data?.channel?.id
    if (channelId) return void navigate(familyConversationPath(channelId))
    bootstrap.mutate(undefined, {
      onError: () => setError(t('card.chatFailed', { name: nessieName })),
      onSuccess: (response) => { void navigate(familyConversationPath(response.channel.id)) },
    })
  }
  const openHelper = (agent: AgentRecord) => {
    setError(null)
    chat.open(agent.id, () => setError(t('card.chatFailed', { name: agent.name })))
  }

  const chatButton = (name: string, onClick: () => void, testId: string, ready = true) => (
    <FamilyButton aria-label={t('card.chatWith', { name })} data-testid={testId}
      disabled={!ready || chat.isPending || bootstrap.isPending} onClick={onClick}>
      {t('card.chat')}
    </FamilyButton>
  )

  return (
    <>
      {error ? <p className="family-helpers-error" role="alert">{error}</p> : null}
      <ul className="family-helper-grid" aria-label={t('tabs.mine')}>
        <HelperCard
          actions={chatButton(nessieName, openNessie, 'family-helper-chat-nessie', !assistant.isPending)}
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
            extra={recruitKey ? <HelperAccess agentId={agent.id} name={agent.name} /> : undefined}
            job={recruitKey ? helperCopy(recruitKey, t).job : agent.role}
            key={agent.id}
            name={agent.name}
            portrait={<AgentAvatar agent={agent} size={72} token={token} />}
            testId={`family-helper-${recruitKey ?? agent.id}`}
          />
        ))}
      </ul>
      <HelperRenameDialog helper={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDialog
        body={removing ? <>
          <p>{t('remove.body', { name: removing.name })}</p>
          {remove.isError ? <p className="family-helpers-error" role="alert">
            {t('remove.failed', { name: removing.name })}
          </p> : null}
        </> : null}
        cancelLabel={t('remove.cancel')}
        confirmLabel={t('remove.confirm')}
        destructive
        onCancel={() => { remove.reset(); setRemoving(null) }}
        onConfirm={() => {
          if (removing) remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })
        }}
        open={removing !== null}
        pending={remove.isPending}
        stackActionsOnPhone
        title={removing ? t('remove.title', { name: removing.name }) : ''}
      />
    </>
  )
}

/** The family's helpers, the shelf that names which of them Nessie provides, and their state. */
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

export const YourHelpersState = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation('family-helpers')
  return (
    <FamilyEmptyState
      action={<FamilyButton onClick={onRetry} tone="quiet">{t('retry')}</FamilyButton>}
      body={t('error')}
    />
  )
}
