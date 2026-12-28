import { DocxImportNotice } from './DocxImportNotice'
import type { KeyboardEvent, ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { isKnowledgeHtml } from '@nessie/schemas'
import { FormError } from '../../shared/FormActions'
import { Pill } from '../../primitives/Pill'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from './knowledge-icons'
import { knowledgePageAncestors } from './page-ancestors'
import { RichTextEditor } from './RichTextEditor'

/** What a person edits about one page: the same fields whether it autosaves or is submitted. */
export type PageFormValues = {
  body: string
  changeComment: string
  labels: string
  labelInput?: string
  parentPageId: string | null
  title: string
}

// Both knowledge page write contracts validate the trimmed title and comment.
export const DOCUMENT_COMMENT_LIMIT = 1000
export const documentTitleIssue = (title: string): 'titleRequired' | 'titleTooLong' | undefined => {
  const trimmed = title.trim()
  if (!trimmed) return 'titleRequired'
  return trimmed.length > 240 ? 'titleTooLong' : undefined
}

type ParentOption = { depth: number; page: KnowledgePageRecord }

const parentOptions = (pages: KnowledgePageRecord[]): ParentOption[] => {
  const folders = pages.filter((page) => page.kind === 'folder')
  const children = new Map<string | null, KnowledgePageRecord[]>()
  for (const page of folders) {
    const key = page.parentPageId ?? null
    children.set(key, [...(children.get(key) ?? []), page])
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.position - right.position || left.title.localeCompare(right.title))
  }

  const result: ParentOption[] = []
  const visited = new Set<string>()
  const append = (parentId: string | null, depth: number) => {
    for (const page of children.get(parentId) ?? []) {
      if (visited.has(page.id)) continue
      visited.add(page.id)
      result.push({ depth, page })
      append(page.id, depth + 1)
    }
  }
  append(null, 0)
  // Corrupt or partially loaded ancestry must not make a valid folder disappear
  // from the location picker.
  for (const page of folders) {
    if (!visited.has(page.id)) result.push({ depth: 0, page })
  }
  return result
}

export const splitLabels = (raw: string): string[] =>
  raw
    .split(',')
    .map((label) => label.trim())
    .filter(Boolean)

/** The trail an edit-mode header shows: space, folders, then the title being typed. */
export const pageLocation = (
  spaceName: string,
  page: KnowledgePageRecord | null | undefined,
  pages: KnowledgePageRecord[],
  title: string,
): string => {
  const pageById = new Map(pages.map((candidate) => [candidate.id, candidate]))
  return [
    spaceName,
    ...knowledgePageAncestors(page ?? undefined, (id) => pageById.get(id)).map((ancestor) => ancestor.title),
    title || 'Untitled document',
  ].join(' / ')
}

/**
 * The borderless writing canvas both editors render: location, title, body,
 * labels and — where the save is a submit — the change comment. It owns no
 * saving; `onChange` reports each edit and `onCommit` the moments a typed
 * field is done (leaving it, Enter in the title), which an autosaving editor
 * sends at once.
 */
export const PageEditorForm = ({
  bodyFormat,
  bodyRef,
  formError,
  recoveredText,
  formId,
  labelsEditable,
  locationEditable,
  onChange,
  onCommit,
  overlay,
  page,
  pages,
  plainFormatting = false,
  reloading = false,
  showChangeComment,
  spaceName,
  titleError,
  titlePlaceholder,
  values,
}: {
  bodyFormat?: 'markdown'
  /** The writing canvas itself, for a layer that measures its headings. */
  bodyRef?: Ref<HTMLDivElement>
  formError?: string
  recoveredText?: { label: string; body: string }
  formId: string
  labelsEditable: boolean
  locationEditable: boolean
  onChange: (patch: Partial<PageFormValues>) => void
  onCommit?: () => void
  /** Drawn over the canvas and scrolling with it: the presence marks. */
  overlay?: ReactNode
  page?: KnowledgePageRecord | null
  pages: KnowledgePageRecord[]
  /** The rich editor's plain formatting row (`RichTextEditor` → `plain`). */
  plainFormatting?: boolean
  /** A rejected revision must be replaced before another edit can be accepted. */
  reloading?: boolean
  showChangeComment: boolean
  spaceName: string
  titleError?: string
  /** What stands in an empty title, where the page is not called a document. */
  titlePlaceholder?: string
  values: PageFormValues
}) => {
  const { t } = useTranslation('knowledgeContent')
  const titleErrorId = `${formId}-title-error`
  const { body, changeComment, labels, parentPageId: draftParentPageId, title } = values
  const committedLabels = splitLabels(labels)
  const labelInput = values.labelInput ?? ''
  const pageById = new Map(pages.map((candidate) => [candidate.id, candidate]))

  const updateLabelInput = (value: string) => {
    const parts = value.split(/[,\s]+/)
    if (parts.length === 1) {
      onChange({ labelInput: value })
      return
    }
    const complete = parts.slice(0, -1).filter(Boolean)
    onChange({
      labels: [...committedLabels, ...complete].join(', '),
      labelInput: parts.at(-1) ?? '',
    })
  }
  // Leaving the label field commits what was typed into a chip.
  const commitLabelInput = () => {
    if (labelInput.trim()) {
      onChange({ labels: [...committedLabels, ...splitLabels(labelInput)].join(', '), labelInput: '' })
    }
    onCommit?.()
  }

  const removeLabel = (index: number) => {
    onChange({ labels: committedLabels.filter((_, position) => position !== index).join(', ') })
    onCommit?.()
  }
  const commitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && onCommit) {
      event.preventDefault()
      onCommit()
    }
  }

  return (
    <div className="h-full overflow-y-auto" inert={reloading}>
      <div
        className="kb-editor-body relative mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 py-10 sm:px-10 sm:py-14 lg:px-16"
        ref={bodyRef}
      >
        {locationEditable ? (
          <div className="mb-8 flex items-center gap-2 text-sm text-[color:var(--tx3)]">
            <span>{t('location')}</span>
            <span aria-hidden="true">/</span>
            <select
              aria-label={t('folder')}
              className="min-w-0 max-w-full bg-transparent font-medium text-[color:var(--tx2)] outline-none focus:text-[color:var(--tx)]"
              onChange={(event) => {
                onChange({ parentPageId: event.target.value || null })
                onCommit?.()
              }}
              value={draftParentPageId ?? ''}
            >
              <option value="">{spaceName}</option>
              {parentOptions(pages).filter(({ page: parent }) => parent.id !== page?.id &&
                !knowledgePageAncestors(parent, (id) => pageById.get(id)).some((item) => item.id === page?.id)
              ).map(({ depth, page: parent }) => (
                <option key={parent.id} value={parent.id}>
                  {`${'  '.repeat(depth + 1)}${parent.title}`}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <input
          aria-describedby={titleError ? titleErrorId : undefined}
          aria-invalid={Boolean(titleError) || undefined}
          aria-label={t('documentTitle')}
          autoFocus
          className="kb-document-title w-full border-none bg-transparent outline-none placeholder:text-[color:var(--tx3)]"
          onBlur={onCommit}
          onChange={(event) => onChange({ title: event.target.value })}
          onKeyDown={commitOnEnter}
          placeholder={titlePlaceholder ?? t('titlePlaceholder')}
          value={title}
        />
        {titleError ? (
          <p className="mt-2 text-sm text-[color:var(--danger-text)]" id={titleErrorId} role="alert">
            {titleError}
          </p>
        ) : null}

        <DocxImportNotice page={page} />
        {recoveredText && <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium">{recoveredText.label}</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words py-3">{recoveredText.body}</pre>
        </details>}
        <FormError className="mt-4">{formError}</FormError>
        {page?.kind !== 'folder' ? <div className="mt-8 flex min-h-[28rem] flex-1 flex-col">
          {bodyFormat === 'markdown' || (page?.latestVersion?.body && !isKnowledgeHtml(page.latestVersion.body)) ? (
            <textarea
              aria-label={t('markdownSource')}
              className="min-h-[28rem] w-full flex-1 resize-y bg-transparent font-mono text-sm outline-none"
              onBlur={onCommit}
              onChange={(event) => onChange({ body: event.target.value })}
              value={body}
            />
          ) : <RichTextEditor
            onBlur={onCommit}
            onChange={(next) => onChange({ body: next })}
            placeholder={t('editorPlaceholder')}
            plain={plainFormatting}
            value={body}
          />}
        </div> : null}

        {page?.kind !== 'folder' && (labelsEditable || showChangeComment)
          ? <div className="mt-10 grid gap-2 border-t border-[color:var(--sep)] py-5">
          {labelsEditable ? <div className="flex min-h-10 flex-wrap items-center gap-2 py-1">
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[color:var(--tx3)]"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              viewBox="0 0 24 24"
            >
              <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-8.2-8.2A2 2 0 0 1 1.8 11V4a2 2 0 0 1 2-2h7a2 2 0 0 1 1.4.6l8.4 8.4a2 2 0 0 1 0 2.8Z" />
              <circle cx="7" cy="7" r="1" />
            </svg>
            {committedLabels.map((label, index) => (
              <Pill key={`${label}-${index}`} radius="chip" tone="muted" uppercase={false}>
                {label}
                <button
                  aria-label={t('removeLabel', { label })}
                  className="ml-1.5 rounded text-[color:var(--tx3)] hover:text-[color:var(--tx)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--accent)]"
                  onClick={() => removeLabel(index)}
                  type="button"
                >
                  <KnowledgeGlyph icon={KNOWLEDGE_ICONS.x} />
                </button>
              </Pill>
            ))}
            <input
              aria-label={t('labels')}
              className="min-w-32 flex-1 border-none bg-transparent py-1 text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
              id={`${formId}-labels`}
              onBlur={commitLabelInput}
              onChange={(event) => updateLabelInput(event.target.value)}
              placeholder={committedLabels.length ? t('addAnotherLabel') : t('addLabels')}
              value={labelInput}
            />
          </div> : null}
          {showChangeComment ? <div className="flex items-center gap-3">
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[color:var(--tx3)]"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              viewBox="0 0 24 24"
            >
              <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z" />
              <path d="M8 10h9M8 14h6" />
            </svg>
            <input
              aria-label={t('changeComment')}
              className="min-w-0 flex-1 border-none bg-transparent py-2 text-sm text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx3)]"
              maxLength={DOCUMENT_COMMENT_LIMIT}
              onChange={(event) => onChange({ changeComment: event.target.value })}
              placeholder={t('changeCommentPlaceholder')}
              value={changeComment}
            />
          </div> : null}
        </div> : null}
        {overlay}
      </div>
    </div>
  )
}
