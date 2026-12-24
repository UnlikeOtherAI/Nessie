import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DESIGN_PICTURES_MAX, starterWireframe } from '@nessie/schemas'
import { useStartDesign } from '../../../facades/knowledge/design-hooks'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { ConversationStarters } from '../../shared/ConversationStarters'
import { Dialog } from '../../shared/Dialog'
import { Input, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { DesignPictureButton } from './html/DesignPictureButton'
import { DESIGN_IDEAS } from './html/DesignStarters'
import { DesignSubjectChips } from './html/DesignSubjectChips'

export type DesignKind = 'website' | 'wireframe'

const NAME_CHARS = 60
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

/** The person's own photos for the page, chosen before there is a page to keep them beside. */
const usePhotos = () => {
  const [chosen, setChosen] = useState<{ file: File; id: number }[]>([])
  const nextId = useRef(0)
  const addPhotos = useCallback((files: File[]) => {
    const pictures = files.filter((file) => file.type.startsWith('image/')).map((file) => {
      nextId.current += 1
      return { file, id: nextId.current }
    })
    setChosen((now) => [...now, ...pictures].slice(0, DESIGN_PICTURES_MAX))
  }, [])
  return useMemo(() => ({
    addPhotos,
    chips: {
      pictures: chosen.map(({ file, id }) => ({ id, name: file.name, state: 'ready' as const })),
      removePicture: (id: number) => setChosen((now) => now.filter((photo) => photo.id !== id)),
    },
    photos: chosen.map(({ file }) => file),
  }), [addPhotos, chosen])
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
  const { addPhotos, chips, photos } = usePhotos()
  const suggested = nameFrom(brief) || t(`newDesign.${kind}.name`)
  const briefRef = useRef<HTMLTextAreaElement>(null)
  const start = useStartDesign()
  const create = (words: string) => {
    if (start.isPending) return
    const name = (title.trim() || suggested).replace(/[\\/]/g, '-')
    start.mutate({
      brief: words, parentPageId, pictures: photos, spaceId, title: name,
      content: kind === 'website'
        ? { file: new File([blankHtmlPage(name, i18n.language)], `${name}.html`, { type: 'text/html' }) }
        : { packageBody: JSON.stringify(starterWireframe({ home: t('wireframe.home'), title: name })) },
    }, {
      // The dialog keeps what was typed and says so below.
      onError: () => undefined,
      onSuccess: ({ asked, page, picturesMissed }) => {
        const missed = !asked ? 'newDesign.notAsked' : picturesMissed ? 'newDesign.photosMissed' : null
        if (missed) pushToast({ body: t(missed), title: t('newDesign.made', { name }) })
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
      {kind === 'wireframe'
        ? <p className="text-sm text-[color:var(--tx2)]">{t('newDesign.wireframe.about')}</p> : null}
      <FormField help={t('newDesign.briefHelp')} label={t('newDesign.brief')}>
        <Textarea onChange={(event) => setBrief(event.target.value)} ref={briefRef} rows={5} value={brief}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} onPaste={(event) => {
            const files = kind === 'website' ? [...event.clipboardData.files] : []
            if (!files.length) return
            event.preventDefault()
            addPhotos(files)
          }} placeholder={t(`newDesign.${kind}.example`)} />
      </FormField>
      {/* A wireframe says what a picture will be; it shows none. */}
      {kind === 'website' ? <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <DesignPictureButton label={t('newDesign.photos')} onPictures={addPhotos} />
          <p className="min-w-0 flex-1 text-xs text-[color:var(--tx3)]">{t('newDesign.photosHelp')}</p>
        </div>
        <DesignSubjectChips subject={chips} />
      </div> : null}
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
