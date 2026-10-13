import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { MessageMarkdown } from '../channels/MessageMarkdown'
import { KnowledgePane } from '../knowledge/KnowledgePane'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { Icon } from '../../primitives/icons'
import type { PublishedSkillDocument } from '../../../facades/platform-skills/agent-hooks'

export const SkillSourceFooter = ({ source }: { source: PublishedSkillDocument['source'] }) => {
  const { t } = useTranslation('platformSkills')
  if (!source) return null
  return <footer className="mt-8 border-t border-[color:var(--sep)] pt-4 text-sm text-[color:var(--tx2)]">
    <h2 className="mb-2 font-medium text-[color:var(--tx)]">{t('sourceTitle')}</h2>
    <p><a className="text-[color:var(--lnk)]" href={source.repository} rel="noreferrer noopener" target="_blank">
      {source.repository}</a></p>
    <p>{source.authors.join(', ')} · {source.license}</p>
    <p className="break-all">{t('sourceCommit', { commit: source.commit })}</p>
    {source.changes ? <p>{source.changes}</p> : null}
  </footer>
}

export const PublishedSkillReader = ({ document, onBack, onReference }: { document: PublishedSkillDocument;
  onBack: () => void; onReference: (path: string) => void }) => {
  const { t } = useTranslation('platformSkills'), navigate = useNavigate(), superuser = useIsSuperAdmin()
  return <KnowledgePane screen leading={<Icon name="book" />} onBack={onBack}
    title={document.path === 'SKILL.md' ? document.name : document.path}
    bottomActions={superuser ? [{ id: 'edit-skills', label: t('editInSkills'), priority: 100,
      onSelect: () => navigate(`/admin/advanced/skills/${document.skillId}`) }] : []}>
    <article className="kb-reader mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <MessageMarkdown allowRemoteImages={false} renderInlineText={text => text} renderLink={({ href, children }) => {
        if (!href) return <span>{children}</span>
        if (/^(https?:|mailto:|#)/iu.test(href)) return <a href={href} rel="noreferrer noopener"
          target={href.startsWith('#') ? undefined : '_blank'}>{children}</a>
        let decoded: string
        try { decoded = decodeURIComponent(href.split('#')[0]!) } catch { return <span>{children}</span> }
        const prefix = document.path.includes('/') ? document.path.slice(0, document.path.lastIndexOf('/') + 1) : ''
        const target = `${prefix}${decoded}`
        return document.references.includes(target) ? <a href={`?skillPath=${encodeURIComponent(target)}`}
          onClick={event => { event.preventDefault(); onReference(target) }}>{children}</a> : <span>{children}</span>
      }}>{document.body}</MessageMarkdown>
      {document.references.length ? <nav aria-label={t('references')} className="mt-6 grid gap-2">
        {document.references.map(path => <button className="min-h-11 text-left text-[color:var(--lnk)]"
          key={path} onClick={() => onReference(path)} type="button">{path}</button>)}
      </nav> : null}
      <SkillSourceFooter source={document.source} />
    </article>
  </KnowledgePane>
}
