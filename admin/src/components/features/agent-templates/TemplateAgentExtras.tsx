import type { AgentPackageAgent, AgentTemplatePortrait } from '@nessie/schemas/agent-packages'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

const Picture = ({ portrait }: { portrait: AgentTemplatePortrait }) => {
  const { t } = useTranslation('agentStore')
  const { t: stylesT } = useTranslation('settings')
  const { token } = useAuthSession()
  const url = useAuthedObjectUrlFromPath(portrait.url, token ?? null)
  const style = portrait.style === 'own'
    ? t('templates.extras.ownPicture') : stylesT(`portraits.styles.${portrait.style}.name`)
  return (
    <figure className="grid w-24 gap-1 text-center" data-testid={`template-picture-${portrait.style}`}>
      <span className="block aspect-square overflow-hidden rounded-[var(--radius-md)] border border-[color:var(--sep)]"
        style={portrait.backgroundColor ? { backgroundColor: portrait.backgroundColor } : undefined}>
        {url ? <img alt={style} className="h-full w-full object-cover" src={url} /> : null}
      </span>
      <figcaption className="text-xs text-[color:var(--tx2)]">
        {style}
        <span className="block text-[color:var(--tx3)]">{t(`templates.extras.pictureOrigin.${portrait.origin}`)}</span>
      </figcaption>
    </figure>
  )
}

const Part = ({ children, count, testId, title }: {
  children: ReactNode; count?: number; testId: string; title: string
}) => (
  <details className="rounded-[var(--radius-md)] border border-[color:var(--sep)]" data-testid={testId}>
    <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-[color:var(--tx)]">
      {title}{count === undefined ? '' : ` (${count})`}
    </summary>
    <div className="grid gap-3 border-t border-[color:var(--sep)] px-3 py-3 text-sm text-[color:var(--tx2)]">
      {children}
    </div>
  </details>
)

const Text = ({ children }: { children: string }) => (
  <pre className={[
    'max-h-[20rem] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)]',
    'bg-[color:var(--overlay-weak)] p-3 font-mono text-[12px] leading-5 text-[color:var(--tx2)]',
  ].join(' ')} tabIndex={0}>{children}</pre>
)

/**
 * What an agent of a template comes with beyond what the form edits: its
 * pictures, its settings, its tools as they were switched, the documents it
 * keeps and its checklists. These are read here and changed where they came
 * from: on the agent the package was downloaded from, or in the package's
 * files before it is uploaded again.
 */
export const TemplateAgentExtras = ({ agent, portraits }: {
  agent: AgentPackageAgent
  portraits: readonly AgentTemplatePortrait[]
}) => {
  const { t } = useTranslation('agentStore')
  const settings = Object.entries({ ...(agent.thinking ? { thinking: agent.thinking } : {}), ...agent.settings })
  const skills = agent.skillPolicy?.selections ?? []
  const hasAny = portraits.length > 0 || settings.length > 0 || agent.tools || agent.apps?.length || agent.needs?.length
    || agent.skillPolicy || agent.documents?.length || agent.checklists?.length
  if (!hasAny) return null
  return (
    <section className="grid gap-3" data-testid="template-agent-extras">
      <div>
        <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('templates.extras.title')}</h3>
        <p className="text-xs text-[color:var(--tx2)]">{t('templates.extras.help')}</p>
      </div>
      {portraits.length > 0 ? (
        <div className="flex flex-wrap gap-3" data-testid="template-agent-pictures">
          {portraits.map((portrait) => <Picture key={portrait.style} portrait={portrait} />)}
        </div>
      ) : null}
      {settings.length > 0 ? (
        <Part count={settings.length} testId="template-agent-settings" title={t('templates.extras.settings')}>
          <dl className="grid gap-1 sm:grid-cols-[12rem_1fr]">
            {settings.map(([field, value]) => (
              <div className="contents" key={field}>
                <dt className="text-[color:var(--tx3)]">{t(`templates.extras.setting.${field}`)}</dt>
                <dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
              </div>
            ))}
          </dl>
        </Part>
      ) : null}
      {agent.tools || agent.apps?.length || agent.needs?.length ? (
        <Part testId="template-agent-exact-tools"
          title={t('templates.extras.tools')}>
          {agent.tools?.on.length ? (
            <p><span className="text-[color:var(--tx3)]">{t('templates.extras.toolsOn')}</span> {agent.tools.on.join(', ')}</p>
          ) : null}
          {agent.tools?.off.length ? (
            <p><span className="text-[color:var(--tx3)]">{t('templates.extras.toolsOff')}</span> {agent.tools.off.join(', ')}</p>
          ) : null}
          {agent.apps?.length ? (
            <p><span className="text-[color:var(--tx3)]">{t('templates.extras.apps')}</span>{' '}
              {agent.apps.map((app) => `${app.name} (${app.toolIds.length})`).join(', ')}</p>
          ) : null}
          {agent.needs?.length ? (
            <p><span className="text-[color:var(--tx3)]">{t('templates.extras.needs')}</span>{' '}
              {agent.needs.map((need) => t(`templates.extras.need.${need}`)).join(', ')}</p>
          ) : null}
        </Part>
      ) : null}
      {agent.skillPolicy ? (
        <Part count={skills.length} testId="template-agent-skill-policy" title={t('templates.extras.skills')}>
          <p>{t(`templates.extras.skillMode.${agent.skillPolicy.mode}`)}</p>
          {skills.length > 0 ? (
            <ul className="grid gap-1">
              {skills.map((row) => (
                <li key={row.slug}>
                  <code className="text-xs">{row.slug}</code>{' '}
                  <span className="text-[color:var(--tx3)]">{t(`templates.extras.skillLoad.${row.loadMode}`)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Part>
      ) : null}
      {agent.documents?.length ? (
        <Part count={agent.documents.length} testId="template-agent-documents" title={t('templates.extras.documents')}>
          {agent.documents.map((document) => (
            <details key={document.path}>
              <summary className="cursor-pointer text-[color:var(--tx)]">
                {document.title} <span className="text-xs text-[color:var(--tx3)]">{document.path}</span>
              </summary>
              <Text>{document.body}</Text>
            </details>
          ))}
        </Part>
      ) : null}
      {agent.checklists?.length ? (
        <Part count={agent.checklists.length} testId="template-agent-checklists" title={t('templates.extras.checklists')}>
          {agent.checklists.map((checklist) => (
            <details key={checklist.name}>
              <summary className="cursor-pointer text-[color:var(--tx)]">{checklist.name}</summary>
              {checklist.description ? <p className="mt-1">{checklist.description}</p> : null}
              <ol className="mt-1 grid list-decimal gap-1 pl-5">
                {checklist.steps.map((step, index) => (
                  <li key={`${index}-${step.title}`}>
                    <span className="text-[color:var(--tx)]">{step.title}</span>
                    {step.instructions ? <span className="block whitespace-pre-wrap">{step.instructions}</span> : null}
                  </li>
                ))}
              </ol>
            </details>
          ))}
        </Part>
      ) : null}
    </section>
  )
}
