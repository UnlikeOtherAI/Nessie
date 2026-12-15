import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isTaskEvalLinkUrl, TASK_EVAL_LINK_LIMIT, type TaskEvalLink } from '@nessie/schemas'
import { useKnowledgePage } from '../../../../facades/knowledge/hooks'
import { knowledgeDocumentPath, readKnowledgeDocumentPath } from '../../../../navigation/knowledge-document-path'
import { Icon } from '../../../primitives/icons'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { isInAppPath, MessageLink } from '../../../shared/MessageLink'
import { KnowledgeDocumentPicker } from '../../knowledge/KnowledgeDocumentPicker'

/** The document an in-app Documents address opens, if it opens one. */
export const evalLinkDocumentId = (url: string): string | null => {
  if (!isInAppPath(url) || !/^\/(knowledge-base|projects)\//.test(url)) return null
  const address = new URL(url, 'https://nessie.invalid')
  return address.searchParams.get('pageId') ?? readKnowledgeDocumentPath(address.pathname)?.at(-1) ?? null
}

/**
 * What a link is called on screen. A link picked from Documents stores no
 * title: each reader sees the document's name through their own read of it,
 * so a ticket never shows a document's name to someone who cannot open it.
 */
const EvalLinkName = ({ link }: { link: TaskEvalLink }) => {
  const { t } = useTranslation('projects')
  const documentId = link.label ? null : evalLinkDocumentId(link.url)
  const page = useKnowledgePage(documentId ?? undefined)
  if (link.label) return <>{link.label}</>
  if (!documentId) return <>{link.url}</>
  return <>{page.data?.title ?? t('evals.documentLink')}</>
}

/**
 * An eval's links. A path inside Nessie opens through the navigation
 * framework — a document opens in Documents, where a file can be downloaded —
 * and any other address opens in a new tab. The page it leads to decides who
 * may see it; a link grants nothing.
 */
export const TaskEvalLinkList = ({ links }: { links: readonly TaskEvalLink[] }) => (
  <ul className="grid min-w-0 gap-0.5" data-testid="task-eval-links">
    {links.map((link, index) => (
      <li className="min-w-0" key={`${index}:${link.url}`}>
        <MessageLink
          className="flex min-h-9 min-w-0 items-center gap-2 rounded-md px-1 text-sm text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)] hover:underline"
          href={link.url}
          title={link.url}
        >
          <Icon className="shrink-0 text-[color:var(--tx3)]" name={isInAppPath(link.url) ? 'file' : 'link'} size="sm" />
          <span className="min-w-0 truncate"><EvalLinkName link={link} /></span>
        </MessageLink>
      </li>
    ))}
  </ul>
)

/** A link being typed: kept as typed, and saved only once every address is one a link may lead to. */
export type EvalLinkDraft = { label: string; url: string }

export const evalLinksReady = (drafts: readonly EvalLinkDraft[]): TaskEvalLink[] | null => {
  const filled = drafts.filter((draft) => draft.label.trim() || draft.url.trim())
  return filled.every((draft) => isTaskEvalLinkUrl(draft.url.trim()))
    ? filled.map((draft) => ({ label: draft.label.trim(), url: draft.url.trim() })) : null
}

/**
 * Editing an eval's links: each has a name and an address, *Add link* adds an
 * empty one, and *Link a document* picks any document the person can open in
 * Documents and adds its address. Every change goes to `onChange`, which saves
 * when typing rests.
 */
export const TaskEvalLinksEditor = ({ drafts, onChange, onCommit, pending }: {
  drafts: readonly EvalLinkDraft[]
  onChange: (next: EvalLinkDraft[], immediate?: boolean) => void
  onCommit: () => void
  pending: boolean
}) => {
  const { t } = useTranslation('projects')
  const [picking, setPicking] = useState(false)
  const full = drafts.length >= TASK_EVAL_LINK_LIMIT
  const set = (index: number, patch: Partial<EvalLinkDraft>) =>
    onChange(drafts.map((draft, at) => at === index ? { ...draft, ...patch } : draft))
  return (
    <div className="grid min-w-0 gap-2" data-testid="task-eval-links-editor">
      <span className="text-xs font-semibold text-[color:var(--tx2)]">{t('evals.links')}</span>
      {drafts.map((draft, index) => {
        // Named by position, so a field's name holds still while its text is typed.
        const number = index + 1
        const invalid = Boolean(draft.url.trim()) && !isTaskEvalLinkUrl(draft.url.trim())
        return (
          <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-start" key={index}>
            <FormField label={t('evals.linkLabel')}>
              <Input aria-label={t('evals.linkLabelFor', { number })} maxLength={200} onBlur={onCommit}
                onChange={(event) => set(index, { label: event.target.value })} value={draft.label} />
            </FormField>
            <FormField error={invalid ? t('evals.linkUrlInvalid') : undefined} label={t('evals.linkUrl')}>
              <Input aria-label={t('evals.linkUrlFor', { number })} maxLength={2000} onBlur={onCommit}
                onChange={(event) => set(index, { url: event.target.value })}
                placeholder={t('evals.linkUrlPlaceholder')} value={draft.url} />
            </FormField>
            <button
              aria-label={t('evals.removeLink', { number })}
              className="admin-button admin-button-secondary h-11 w-11 self-end !p-0"
              disabled={pending}
              onClick={() => onChange(drafts.filter((_, at) => at !== index), true)}
              type="button"
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
        )
      })}
      {picking ? (
        <div className="grid min-w-0 gap-2" data-testid="task-eval-document-picker">
          <KnowledgeDocumentPicker label={t('evals.chooseDocument')} mode="any"
            onSelect={({ spaceId, page }) => {
              if (!page) return
              setPicking(false)
              // The address only: the name is each reader's own read of the document.
              onChange([...drafts, { label: '', url: knowledgeDocumentPath('/knowledge-base', spaceId, [page.id]) }], true)
            }} />
          <div><button className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setPicking(false)} type="button">{t('evals.cancel')}</button></div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-secondary admin-button-compact gap-1.5"
          disabled={pending || full || picking} onClick={() => setPicking(true)} type="button">
          <Icon name="file" size="sm" />{t('evals.linkDocument')}
        </button>
        <button className="admin-button admin-button-secondary admin-button-compact gap-1.5"
          disabled={pending || full} onClick={() => onChange([...drafts, { label: '', url: '' }])} type="button">
          <Icon name="link" size="sm" />{t('evals.addLink')}
        </button>
      </div>
    </div>
  )
}
