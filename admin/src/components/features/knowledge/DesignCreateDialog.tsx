import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { starterWireframe } from '@nessie/schemas'
import { useStartDesign } from '../../../facades/knowledge/design-hooks'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { ConversationStarters } from '../../shared/ConversationStarters'
import { Dialog } from '../../shared/Dialog'
import { Input, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { DESIGN_IDEAS } from './html/DesignStarters'

export type DesignKind = 'website' | 'wireframe'

const NAME_CHARS = 48
/** The first few words of what it is for. A name should tell one website from the next. */
const nameFrom = (brief: string): string => {
  const start = brief.trim().split(/[:;,!?\n\u3001\u3002\uff0c\uff1a\uff1b]/, 1)[0]!.trim()
  if (start.length <= NAME_CHARS) return start
  const cut = start.slice(0, NAME_CHARS + 1)
  return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : NAME_CHARS)
}

/** A page with nothing on it. It says what a browser needs to know, and the designer writes the rest. */
export const blankHtmlPage = (title: string, language: string): string => {
  const doc = document.implementation.createHTMLDocument(title)
  doc.documentElement.lang = language
  return `<!DOCTYPE html>\n<html lang="${doc.documentElement.lang}">\n<head>\n<meta charset="utf-8">\n`
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + `${doc.querySelector('title')!.outerHTML}\n</head>\n<body>\n</body>\n</html>\n`
}

/**
 * A new website or wireframe starts from what it is for. The designer is asked
 * as the page is made, so the person arrives at a page that is being drawn.
 */
export const DesignCreateDialog = ({ kind, onClose, onCreated, parentPageId, spaceId }: {
  kind: DesignKind
  onClose: () => void
  onCreated: (page: KnowledgePageRecord) => void
  parentPageId: string | null
  /** Null puts it in the person's own documents. */
  spaceId: string | null
}) => {
  const { i18n, t } = useTranslation('knowledgeContent')
  const { pushToast } = useToasts()
  const [brief, setBrief] = useState('')
  const [title, setTitle] = useState('')
  const suggested = nameFrom(brief) || t(`newDesign.${kind}.name`)
  const briefRef = useRef<HTMLTextAreaElement>(null)
  const start = useStartDesign()
  const create = (words: string) => {
    if (start.isPending) return
    const name = (title.trim() || suggested).replace(/[\\/]/g, '-')
    start.mutate({
      brief: words, parentPageId, spaceId, title: name,
      content: kind === 'website'
        ? { file: new File([blankHtmlPage(name, i18n.language)], `${name}.html`, { type: 'text/html' }) }
        : { packageBody: JSON.stringify(starterWireframe({ home: t('wireframe.home'), title: name })) },
    }, {
      // The dialog keeps what was typed and says so below.
      onError: () => undefined,
      onSuccess: ({ asked, page }) => {
        if (!asked) pushToast({ body: t('newDesign.notAsked'), title: t('newDesign.made', { name }) })
        onCreated(page)
      },
    })
  }
  return <Dialog dismissDisabled={start.isPending} initialFocusRef={briefRef} onClose={onClose} open size="lg"
    title={t(`newDesign.${kind}.title`)}>
    <form className="grid gap-4 pt-3" data-kind={kind} data-testid="design-create-dialog" onSubmit={(event) => {
      event.preventDefault()
      if (brief.trim()) create(brief)
    }}>
      <FormField help={t('newDesign.briefHelp')} label={t('newDesign.brief')}>
        <Textarea onChange={(event) => setBrief(event.target.value)} ref={briefRef} rows={5} value={brief}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} placeholder={t(`newDesign.${kind}.example`)} />
      </FormField>
      <ConversationStarters label={t('newDesign.ideas')} onSelect={(idea) => { setBrief(idea); briefRef.current?.focus() }}
        starters={DESIGN_IDEAS.map((idea) => ({
          label: t(`htmlWorkbench.starters.ideas.${idea}`), message: t(`htmlWorkbench.starters.briefs.${idea}`),
        }))} />
      <FormField label={t('newDesign.name')}>
        <Input onChange={(event) => setTitle(event.target.value)} placeholder={suggested} value={title} />
      </FormField>
      {start.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('newDesign.failed')}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button className="admin-button admin-button-secondary" disabled={start.isPending} onClick={() => create('')}
          type="button">{t('newDesign.empty')}</button>
        <button className="admin-button admin-button-primary" disabled={!brief.trim() || start.isPending} type="submit">
          {t(start.isPending ? 'newDesign.starting' : 'newDesign.start')}
        </button>
      </div>
    </form>
  </Dialog>
}
