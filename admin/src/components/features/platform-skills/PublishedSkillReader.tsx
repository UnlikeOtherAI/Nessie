import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { KnowledgePane } from '../knowledge/KnowledgePane'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { Icon } from '../../primitives/icons'
import type { PublishedSkillDocument } from '../../../facades/platform-skills/agent-hooks'
import { SkillClassification } from './SkillClassification'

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
    {source.distribution ? <p>{t('distribution')}: <a className="break-all text-[color:var(--lnk)]"
      href={`${source.distribution.repository}/tree/${source.distribution.commit}`} rel="noreferrer noopener"
      target="_blank">{source.distribution.repository} · {source.distribution.commit}</a></p> : null}
    {source.licenseNotices?.length || source.notices.length ? <details className="mt-2">
      <summary className="min-h-11 cursor-pointer py-3">{t('licenseNotices')}</summary>
      {source.notices.map(notice => <p className="my-2" key={notice}>{notice}</p>)}
      {source.licenseNotices?.map(notice => <section className="my-3" key={notice.path}>
        <h3 className="break-all font-medium">{notice.path}</h3>
        <pre className="whitespace-pre-wrap break-words text-xs">{notice.body}</pre>
      </section>)}
    </details> : null}
  </footer>
}

export const PublishedSkillReader = ({ document, onBack, onReference }: { document: PublishedSkillDocument;
  onBack: () => void; onReference: (path: string) => void }) => {
  const { t } = useTranslation('platformSkills'), navigate = useOpenRoute(), superuser = useIsSuperAdmin()
  return <KnowledgePane leading={<Icon name="book" />} onBack={onBack}
    title={document.path === 'SKILL.md' ? document.name : document.path}
    bottomActions={superuser ? [{ id: 'edit-skills', label: t('editInSkills'), priority: 100,
      onSelect: () => navigate(`/admin/advanced/skills/${document.skillId}`) }] : []}>
    <article className="kb-reader mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <div className="mb-4"><SkillClassification value={document.classification} /></div>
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
