import type { AgentTemplateDetail } from '@nessie/schemas'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { CatalogContentCheckDetails } from '../../shared/CatalogContentCheckDetails'
import { Section } from '../../shared/PageBody'
import { diffChanged, lineDiff, type DiffLine } from '../agent-store/publish/line-diff'
import {
  agentTemplateAgentPath,
  agentTemplatePublishBlock,
  type AgentTemplateChange,
} from './agent-template-view'

/** `agents/<id>/AGENTS.md` and `agents/<id>/personality.md`: the agent a checked file belongs to, and which text. */
const partOfPath = (path: string): { agent: string; which: 'instructions' | 'personality' } | null => {
  const match = /^agents\/([^/]+)\/(AGENTS|personality)\.md$/u.exec(path)
  return match ? { agent: match[1]!, which: match[2] === 'AGENTS' ? 'instructions' : 'personality' } : null
}

/**
 * The safety check of the working copy: what it is, how it stands, and where
 * anything it found is. It is asked for from here or from the page's next
 * step; an uploaded package's check starts by itself.
 */
export const TemplateCheckTab = ({ checking, detail, onCheck }: {
  checking: boolean
  detail: AgentTemplateDetail
  onCheck: () => void
}) => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const block = agentTemplatePublishBlock(detail)
  const running = block === 'checking'
  const state = detail.revision === 0 ? 'shipped' : !detail.check ? 'none' : running ? 'running'
    : detail.check.state === 'clean' ? 'clean' : 'found'
  const paths = detail.draft.agents.flatMap((agent) => [
    `agents/${agent.id}/AGENTS.md`, `agents/${agent.id}/personality.md`,
  ])
  const missingSkills = detail.skills.filter((skill) => !skill.published)

  return (
    <Section description={t('templates.check.description')} title={t('templates.tabs.check')}>
      <div className="grid max-w-2xl gap-4" data-testid="template-check">
        {/* While changes wait, the page's next step above already says how the check stands. */}
        {block === 'nothing_to_publish' ? (
          <Notice data-testid={`template-check-${state}`} tone={state === 'clean' ? 'success' : 'neutral'}>
            {t(`templates.check.state.${state}`)}
          </Notice>
        ) : <span data-testid={`template-check-${state}`} hidden />}
        <CatalogContentCheckDetails
          documentPaths={paths}
          onDocument={(path) => {
            const part = partOfPath(path)
            if (part) void navigate(agentTemplateAgentPath(detail.key, part.agent))
          }}
          // Named as the editor names it: whose text, and which one.
          pathLabel={(path) => {
            const part = partOfPath(path)
            const name = part ? detail.draft.agents.find((agent) => agent.id === part.agent)?.name : undefined
            if (part && name) return `${name} · ${t(`templates.agent.${part.which}`)}`
            return path === 'bundle' ? t('templates.check.wholePackage') : undefined
          }}
          review={detail.check}
        />
        {detail.revision > 0 && !running ? (
          <div>
            <button className="admin-button admin-button-secondary" data-testid="template-check-again"
              disabled={checking} onClick={onCheck} type="button">
              {t(detail.check ? 'templates.check.again' : 'templates.check.run')}
            </button>
          </div>
        ) : null}
        {/* Only when something is missing: a skill that is published needs nothing from anybody. */}
        {missingSkills.length > 0 ? (
          <div className="grid gap-2" data-testid="template-skills">
            <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('templates.check.skillsTitle')}</h3>
            <p className="text-sm text-[color:var(--tx2)]">{t('templates.check.skillsMissing')}</p>
            <ul className="grid gap-1 text-sm">
              {missingSkills.map((skill) => (
                <li className="flex flex-wrap items-center gap-2" key={skill.slug}>
                  <code className="text-xs text-[color:var(--tx2)]">{skill.slug}</code>
                  <span className="text-[color:var(--tx3)]">{t('templates.check.skillNotPublished')}</span>
                  <Link className="text-[color:var(--lnk)] hover:underline" to={skill.skillId
                    ? `/admin/advanced/skills/${encodeURIComponent(skill.skillId)}` : '/admin/advanced/skills'}>
                    {t('templates.check.openSkill')}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Section>
  )
}

const LINE_CLASS: Record<DiffLine['kind'], string> = {
  added: 'bg-[color:var(--success-soft)] text-[color:var(--tx)]',
  removed: 'bg-[color:var(--danger-soft)] text-[color:var(--tx2)] line-through',
  same: 'text-[color:var(--tx2)]',
}
const LINE_SIGN: Record<DiffLine['kind'], string> = { added: '+', removed: '−', same: ' ' }

/** One text as teams have it against the working copy, line by line. */
const TextChange = ({ after, before }: { after: string; before: string }) => {
  const lines = useMemo(() => lineDiff(before, after), [before, after])
  if (!diffChanged(lines)) return null
  return (
    <pre className={[
      'max-h-[24rem] overflow-auto rounded-[var(--radius-md)] border border-[color:var(--sep)]',
      'bg-[color:var(--overlay-weak)] py-2 font-mono text-[12px] leading-5',
    ].join(' ')} tabIndex={0}>
      {lines.map((line, index) => (
        <span className={`block whitespace-pre-wrap break-words px-3 ${LINE_CLASS[line.kind]}`}
          data-diff={line.kind} key={`${index}-${line.kind}`}>
          <span aria-hidden="true" className="mr-2 select-none text-[color:var(--tx3)]">{LINE_SIGN[line.kind]}</span>
          {line.text}
        </span>
      ))}
    </pre>
  )
}

/**
 * What publishing would change for teams: the working copy against what they
 * are offered now. Short changes first, then each changed text.
 */
export const TemplateChangesTab = ({ changes, detail }: {
  changes: readonly AgentTemplateChange[]
  detail: AgentTemplateDetail
}) => {
  const { t } = useTranslation('agentStore')
  const none = !detail.hasUnpublishedChanges || changes.length === 0
  return (
    <Section description={t(detail.livePackage ? 'templates.changes.description' : 'templates.changes.descriptionNew')}
      title={t('templates.tabs.changes')}>
      {none ? (
        <p className="text-sm text-[color:var(--tx3)]" data-testid="template-changes-none">
          {t('templates.changes.none')}
        </p>
      ) : (
        <ul className="grid max-w-3xl gap-4" data-testid="template-changes">
          {changes.map((change, index) => (
            <li className="grid gap-2 text-sm" key={`${change.kind}-${index}`}>
              {change.kind === 'agent_added' ? <span>{t('templates.changes.agentAdded', { name: change.name })}</span>
                : change.kind === 'agent_removed'
                  ? <span>{t('templates.changes.agentRemoved', { name: change.name })}</span>
                  : change.kind === 'setting' ? (
                    <span>
                      <span className="font-medium text-[color:var(--tx)]">
                        {[change.agentName, t(`templates.changes.fields.${change.field}`)].filter(Boolean).join(' · ')}
                      </span>
                      <span className="mt-1 block text-[color:var(--tx3)] line-through">
                        {change.before || t('templates.changes.empty')}
                      </span>
                      <span className="block text-[color:var(--tx2)]">
                        {change.after || t('templates.changes.empty')}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="font-medium text-[color:var(--tx)]">
                        {change.agentName} · {t(`templates.agent.${change.which}`)}
                      </span>
                      <TextChange after={change.after} before={change.before} />
                    </>
                  )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
