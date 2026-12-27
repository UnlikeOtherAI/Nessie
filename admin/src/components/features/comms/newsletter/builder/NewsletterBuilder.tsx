import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  UiLanguageSchema,
  newsletterPictureIds,
  type NewsletterCampaign,
  type NewsletterEmailDocument,
} from '@nessie/schemas'

import {
  useNewsletterSettings,
  useUpdateNewsletterCampaign,
} from '../../../../../facades/comms-newsletter/hooks'
import { SaveTemplateDialog } from '../CampaignDialogs'
import { EmailPreviewDialog } from '../email/EmailPreviewDialog'
import { useNewsletterTeam } from '../email/useNewsletterTeam'
import { BuilderCanvasProvider, type BuilderCanvas } from './builder-config'
import { BuilderDesigner, type BuilderMeta } from './BuilderDesigner'
import { canvasRenderContext } from './canvas-render'
import { BuilderLayout } from './BuilderLayout'
import { NewsletterEditor } from './NewsletterEditor'
import { NewsletterPicturesProvider, useNewsletterPictures } from './pictures'
import { useBuilderSave } from './useBuilderSave'
import { useBuilderWords } from './useBuilderWords'
import './builder.css'

type BuilderProps = {
  campaign: NewsletterCampaign
  /** Pins the designer dock open or closed; absent, open on a wide screen. */
  initialDesignerOpen?: boolean
  onDone: () => void
  /** Reads the campaign again: the email changed under this screen. */
  onReload: () => void
}

/** The part that needs the pictures: Puck itself, with what the canvas knows around it. */
const Editor = ({ campaign, document, initialDesignerOpen, onChange, onDone, onReload, save }: BuilderProps & {
  document: NewsletterEmailDocument
  onChange: (next: NewsletterEmailDocument) => void
  save: ReturnType<typeof useBuilderSave>
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const team = useNewsletterTeam()
  const settings = useNewsletterSettings()
  const pictures = useNewsletterPictures()
  const { dictionary, words } = useBuilderWords(team.name)
  const [dialog, setDialog] = useState<'preview' | 'template' | null>(null)
  // The subject and preview text as the designer may have rewritten them here; the campaign page owns their fields.
  const updateCampaign = useUpdateNewsletterCampaign()
  const [meta, setMeta] = useState<BuilderMeta>({ previewText: campaign.previewText, subject: campaign.subject })
  const { mutate: writeMeta } = updateCampaign
  const onMeta = useCallback((patch: Partial<BuilderMeta>) => {
    setMeta((current) => ({ ...current, ...patch }))
    writeMeta({ id: campaign.id, patch })
  }, [campaign.id, writeMeta])

  const postalAddress = settings.data?.postalAddress ?? ''
  const language = UiLanguageSchema.safeParse(i18n.language)
  const render = useMemo(() => canvasRenderContext({
    assetOrigin: window.location.origin, language: language.success ? language.data : 'en-GB', logoUrl: team.logoUrl,
    noPicture: t('builder.noPicture'), pictureUrl: pictures.urlFor, postalAddress, teamName: team.name,
  }), [language.data, language.success, pictures.urlFor, postalAddress, t, team.logoUrl, team.name])
  const canvas = useMemo<BuilderCanvas>(() => ({
    empty: document.content.length === 0,
    emptyHint: t('builder.emptyCanvas'),
    footer: words.footer,
    labels: { noPicture: t('builder.noPicture') },
    logoUrl: team.logoUrl,
    pictureUrl: pictures.urlFor,
    postalAddress,
    render,
    teamName: team.name,
  }), [document.content.length, pictures.urlFor, postalAddress, render, t, team.logoUrl, team.name, words.footer])

  const finishing = useRef(false)
  const done = async () => {
    if (finishing.current) return
    // Like the native editors, let someone leave an already displayed conflict without writing over it.
    if (save.state === 'conflict') return onDone()
    finishing.current = true
    const saved = await save.flush()
    finishing.current = false
    if (saved) onDone()
  }

  return (
    <BuilderCanvasProvider value={canvas}>
      <NewsletterEditor
        canEdit={campaign.status === 'draft' && save.state !== 'conflict'}
        content={campaign.content}
        dictionary={dictionary}
        onChange={onChange}
        saveState={save.state}
        words={words}
      >
        <BuilderLayout
          campaignName={campaign.name}
          designer={<BuilderDesigner campaignName={campaign.name} meta={meta} onMeta={onMeta} />}
          initialDesignerOpen={initialDesignerOpen}
          onDone={() => void done()}
          onPreview={() => setDialog('preview')}
          onReload={onReload}
          onRetry={() => void save.flush()}
          onSaveTemplate={() => setDialog('template')}
          saveState={save.state}
          subject={meta.subject}
        />
      </NewsletterEditor>
      <EmailPreviewDialog
        email={{
          content: document, fromName: campaign.fromName, previewText: meta.previewText,
          senderAddress: campaign.sender?.address ?? null, subject: meta.subject,
        }}
        onClose={() => setDialog(null)}
        open={dialog === 'preview'}
        pictureUrl={pictures.urlFor}
      />
      <SaveTemplateDialog content={document} onClose={() => setDialog(null)} open={dialog === 'template'} />
    </BuilderCanvasProvider>
  )
}

/**
 * The email builder (docs/standards/newsletter.md → "The email"). It is Puck
 * with the newsletter's own blocks: a block is dragged in or pressed, text is
 * typed on the canvas itself, and what is edited is the stored document. The
 * builder saves by itself; Done waits for the last write and returns to the
 * campaign.
 */
export const NewsletterBuilder = (props: BuilderProps) => {
  const { campaign } = props
  const settings = useNewsletterSettings()
  const [document, setDocument] = useState<NewsletterEmailDocument>(campaign.content)
  const save = useBuilderSave(campaign.id, campaign.contentRevision)
  const { change } = save
  const onChange = useCallback((next: NewsletterEmailDocument) => {
    setDocument(next)
    change(next)
  }, [change])
  const wanted = useMemo(() => newsletterPictureIds(document), [document])
  return (
    <NewsletterPicturesProvider folder={settings.data?.picturesFolder ?? null} wanted={wanted}>
      <Editor {...props} document={document} onChange={onChange} save={save} />
    </NewsletterPicturesProvider>
  )
}
