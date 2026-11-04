import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AgentMemoryDetail as AgentMemoryDetailRecord } from '@nessie/schemas'
import { useAgentMemoryActions } from '../../../facades/memory/hooks'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { LearningRevisionEditor } from './LearningRevisionEditor'
import { memoryErrorText, memorySourceLabel, memoryStateLabel } from './memory-labels'
import { Switch } from '../../primitives/Switch'

/**
 * One memory, whole: its text, what kind it is and whether it is in use or a
 * draft, every place it was learned (each a link where the place has a page),
 * and — for whoever may change it — Correct and Forget.
 */
export const AgentMemoryDetail = ({ agentId, memory, onChanged }: {
  agentId: string
  memory: AgentMemoryDetailRecord
  /** The revision to show next: the saved draft, or null once forgotten. */
  onChanged: (next: { forgotten: boolean; revisionId: string | null; state?: 'draft' | 'active' }) => void
}) => {
  const { t } = useTranslation('agents')
  const actions = useAgentMemoryActions(agentId)
  const [editing, setEditing] = useState(false)
  const [forgetting, setForgetting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // Empty section anchors belong to the learned-document format, not its reading view.
  const markdown = memory.learning
    ? memory.markdown.replace(/^<a id="[a-z-]+"><\/a>[ \t]*\r?$/gmu, '')
    : memory.markdown

  const forget = async () => {
    setFailure(null)
    try {
      await actions.forget.mutateAsync(memory.revisionId)
      setForgetting(false)
      onChanged({ forgotten: true, revisionId: null })
    } catch (error) {
      setForgetting(false)
      setFailure(memoryErrorText(error, t))
    }
  }

  return (
    <article className="grid gap-4" data-testid="memory-detail">
      <div className="flex flex-wrap items-center gap-2">
        {memory.slot ? <Pill size="sm" tone="accent">{t(`memories.slots.${memory.slot}`)}</Pill> : null}
        <Pill size="sm" tone="outline">{t(`memories.roles.${memory.role}`)}</Pill>
        <Pill size="sm" tone={memory.state === 'active' ? 'success' : memory.state === 'candidate' ? 'warning' : 'muted'}>
          {memoryStateLabel(memory, t)}
        </Pill>
        <Pill size="sm" tone="muted">{t(memory.scope === 'shared' ? 'memories.shared' : 'memories.personal')}</Pill>
      </div>
      {memory.learning ? (
        <section className="grid gap-2">
          {['candidate', 'provisional'].includes(memory.state) ? <Notice size="sm" tone="warning">
            {t('memories.unverifiedProcedure')}
          </Notice> : null}
          <p className="text-sm text-[color:var(--tx2)]">{t('memories.evidence', memory.learning)}</p>
          <p className="text-xs text-[color:var(--tx3)]">{t('memories.reliableHelp')}</p>
          {memory.learning.lastSuccessfulRunHref ? <Link className="text-sm text-[color:var(--lnk)] hover:underline"
            to={memory.learning.lastSuccessfulRunHref}>{t('memories.lastSuccessfulRun')}</Link> : null}
          {memory.learning.stateReason ? <p className="text-xs text-[color:var(--tx3)]">
            {t(`memories.stateReasons.${memory.learning.stateReason}`)}
          </p> : null}
          <div className="flex items-center gap-2">
            <Switch checked={memory.state === 'active'} label={t('memories.reliable')}
            disabled={!memory.learning.canSetReliable || actions.reliable.isPending}
            onChange={(reliable) => {
              setFailure(null)
              void actions.reliable.mutateAsync({ revisionId: memory.revisionId, reliable })
                .catch(error => setFailure(memoryErrorText(error, t)))
            }} />
            <span className="text-sm text-[color:var(--tx)]">{t('memories.reliable')}</span>
          </div>
          {!memory.learning.canSetReliable ? <p className="text-xs text-[color:var(--tx3)]">
            {t(`memories.reliableBlocked.${memory.learning.reliableRefusal ?? 'write_denied'}`)}
          </p> : null}
        </section>
      ) : null}
      <div className="min-w-0 break-words text-sm leading-6 text-[color:var(--tx)]">
        <MessageMarkdown allowRemoteImages={false} renderInlineText={(text) => text}>{markdown}</MessageMarkdown>
      </div>
      <section aria-labelledby={`memory-sources-${memory.revisionId}`} className="grid gap-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]" id={`memory-sources-${memory.revisionId}`}>
          {t('memories.learnedIn')}
        </h3>
        <ul className="grid gap-1 text-sm" data-testid="memory-sources">
          {memory.sources.map((source, index) => (
            <li className="text-[color:var(--tx2)]" key={`${source.kind}-${source.label ?? ''}-${index}`}>
              {source.href ? (
                <Link className="text-[color:var(--lnk)] hover:underline" to={source.href}>{memorySourceLabel(source, t)}</Link>
              ) : memorySourceLabel(source, t)}
            </li>
          ))}
        </ul>
      </section>
      {memory.otherAgent ? <Notice size="sm" tone="neutral">{t('memories.otherAgent')}</Notice> : null}
      {failure ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{failure}</p> : null}
      {memory.canEdit || memory.canForget ? (
        <div className="flex flex-wrap gap-2">
          {memory.canEdit ? (
            <button className="admin-button admin-button-secondary" onClick={() => setEditing(true)} type="button">
              {t('memories.edit')}
            </button>
          ) : null}
          {memory.canForget ? (
            <button className="admin-button admin-button-danger" onClick={() => setForgetting(true)} type="button">
              {t('memories.forget')}
            </button>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <LearningRevisionEditor
          close={() => setEditing(false)}
          local={memory.store === 'local' && memory.correctionState === 'active'}
          localCandidate={memory.store === 'local' && memory.revisionId.startsWith('learned.')}
          markdown={memory.markdown}
          save={async (markdown) => {
            const result = await actions.edit.mutateAsync({ markdown, revisionId: memory.revisionId })
            onChanged({ forgotten: false, revisionId: result.revisionId, state: result.state })
          }}
        />
      ) : null}
      <ConfirmDialog
        body={t('memories.forgetBody')}
        cancelLabel={t('memories.cancel')}
        confirmLabel={t('memories.forget')}
        destructive
        onCancel={() => setForgetting(false)}
        onConfirm={() => void forget()}
        open={forgetting}
        pending={actions.forget.isPending}
        title={t('memories.forgetTitle')}
      />
    </article>
  )
}
