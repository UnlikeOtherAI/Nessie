import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'

import type { WebsiteChatEditor } from '../../components/features/comms/website-chat/useWebsiteChatEditor'
import { HireRecruitDoorway } from '../../components/features/recruits/RecruitSetupList'
import { Icon } from '../../components/primitives/icons'
import { Pill } from '../../components/primitives/Pill'
import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { Select } from '../../components/shared/FormControls'
import { SetupStep } from '../../components/shared/SetupStep'
import { useCommsEndpointAgents } from '../../facades/comms/agents'
import { useEnableWebsiteChatSupport, useWebsiteChatFolderCandidates } from '../../facades/comms/website-chat'
import { useAuthSession } from '../../providers/auth-session-context'
import { ChannelAgentsSection } from './ChannelAgentsSection'
import { ChannelPeopleSection } from './ChannelPeopleSection'

/**
 * The folders an agent answers visitors from on this channel — the whole of
 * what a public run may read (docs/plans/2026-10-16-website-chat/overview.md,
 * decision 2). Chips for what is chosen, one select to add another, and the
 * sentence that says what the list means.
 */
const AnswerFolders = ({ editor, endpoint }: { editor: WebsiteChatEditor; endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('websiteChat')
  const chosen = editor.draft.answerSources
  const candidates = useWebsiteChatFolderCandidates(endpoint.id, endpoint.canManageAgents)
  const options = (candidates.data?.spaces ?? [])
    .filter((space) => !chosen.some((item) => item.spaceId === space.spaceId))
  return (
    <section aria-labelledby="website-chat-folders" className="space-y-2 border-t border-[color:var(--sep)] py-4"
      data-testid="website-chat-folders">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="website-chat-folders">{t('answers.folders')}</h3>
      {chosen.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((source) => (
            <li key={source.spaceId}>
              <Pill radius="chip" size="md" tone="outline" uppercase={false}>
                <Icon name="folder" size="sm" />
                <span className="ml-1">{source.name}</span>
                {endpoint.canManageAgents ? (
                  <button
                    aria-label={t('answers.removeFolder', { name: source.name })}
                    className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded hover:bg-[color:var(--overlay)]"
                    onClick={() => editor.setAnswerSources(chosen.filter((item) => item.spaceId !== source.spaceId))}
                    type="button"
                  >
                    <Icon name="x" size="xs" />
                  </button>
                ) : null}
              </Pill>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[color:var(--warning-text)]">{t('answers.foldersEmpty')}</p>
      )}
      {endpoint.canManageAgents ? (
        candidates.isError ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('answers.foldersError')}</p>
        ) : candidates.isSuccess && options.length === 0 && chosen.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('answers.noFolderCandidates')}</p>
        ) : options.length > 0 ? (
          <div className="sm:max-w-xs">
            <Select
              aria-label={t('answers.chooseFolder')}
              onChange={(event) => {
                const space = options.find((item) => item.spaceId === event.target.value)
                if (space) editor.setAnswerSources([...chosen, { name: space.name, spaceId: space.spaceId }])
              }}
              size="compact"
              value=""
            >
              <option value="">{t('answers.addFolder')}</option>
              {options.map((space) => <option key={space.spaceId} value={space.spaceId}>{space.name}</option>)}
            </Select>
          </div>
        ) : null
      ) : null}
      <p className="text-sm text-[color:var(--tx3)]">{t('answers.foldersHelp')} {t('answers.foldersWho')}</p>
    </section>
  )
}

/**
 * Step 3 — who answers: the people with access and the agents, as every
 * channel's page has them, with Nessie's Support agent offered in one press
 * while nobody drafts or replies, and the folders an agent may answer from.
 */
export const WebsiteChatAnswersSection = ({ editor, endpoint }: {
  editor: WebsiteChatEditor
  endpoint: CommsEndpoint
}) => {
  const { t } = useTranslation('websiteChat')
  const { token } = useAuthSession()
  const agents = useCommsEndpointAgents(endpoint.id, endpoint.canManageAgents)
  const enableSupport = useEnableWebsiteChatSupport(endpoint.id)
  const [supportError, setSupportError] = useState('')
  const responder = agents.data?.agents.find((agent) => agent.mode === 'auto' || agent.mode === 'draft') ?? null
  // The team's Support agent once one exists; the first press makes it from Nessie's template.
  const support = editor.draft.supportAgent
  const offerSupport = endpoint.canManageAgents && agents.isSuccess && responder === null
  const addSupport = async () => {
    setSupportError('')
    try {
      await enableSupport.mutateAsync()
    } catch (cause) {
      // The two refusals a manager can act on are said in their own words.
      const code = cause instanceof ApiClientError ? cause.code : undefined
      setSupportError(code === 'AGENT_NAME_CONFLICT' ? t('answers.support.nameConflict')
        : code === 'RESPONDER_EXISTS' ? t('answers.support.responderExists')
          : t('answers.support.error'))
    }
  }
  return (
    <SetupStep done={responder !== null} number={3} testId="website-chat-answers" title={t('answers.title')}>
      <p className="text-sm text-[color:var(--tx2)]">{t('answers.lead')} {t('answers.aiDisclosure')}</p>
      {endpoint.canManage ? <ChannelPeopleSection endpointId={endpoint.id} provider={endpoint.provider} /> : null}
      {offerSupport ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[color:var(--sep)] p-3"
          data-testid="website-chat-support-offer">
          {support ? (
            <AgentAvatar agentId={support.agentId} size="md" token={token} />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--accent-soft)]
              text-[color:var(--accent)]" aria-hidden="true">
              <Icon name="bot" size="lg" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[color:var(--tx)]">{support?.name ?? t('answers.support.name')}</span>
              <Pill size="sm" tone="muted" uppercase={false}>{t('answers.support.providedBy')}</Pill>
            </div>
            <p className="text-sm text-[color:var(--tx3)]">{t('answers.support.body')}</p>
          </div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={enableSupport.isPending}
            onClick={() => void addSupport()}
            type="button"
          >
            {enableSupport.isPending ? t('answers.support.adding') : t('answers.support.add')}
          </button>
          {supportError ? <p className="w-full text-sm text-[color:var(--danger-text)]" role="alert">{supportError}</p> : null}
        </div>
      ) : null}
      {offerSupport ? <p className="text-sm"><HireRecruitDoorway /></p> : null}
      {endpoint.canManageAgents || endpoint.roomChannelId ? <ChannelAgentsSection endpoint={endpoint} /> : null}
      <AnswerFolders editor={editor} endpoint={endpoint} />
    </SetupStep>
  )
}
