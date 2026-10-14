import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Puck, type Data } from '@puckeditor/core'
import {
  NewsletterEmailDocumentSchema,
  newsletterPictureIds,
  type NewsletterCampaign,
  type NewsletterEmailDocument,
} from '@nessie/schemas'
import '@puckeditor/core/no-external.css'

import {
  useNewsletterSettings,
  useNewsletterTemplates,
  useSaveNewsletterTemplate,
  useUpdateNewsletterCampaign,
} from '../../../../../facades/comms-newsletter/hooks'
import { SaveTemplateDialog } from '../CampaignDialogs'
import { EmailPreviewDialog } from '../email/EmailPreviewDialog'
import { useNewsletterTeam } from '../email/useNewsletterTeam'
import { BuilderCanvasProvider, createBuilderConfig, type BuilderCanvas } from './builder-config'
import { BuilderActionBar } from './BuilderActionBar'
import { BuilderDesigner, type BuilderMeta } from './BuilderDesigner'
import { BuilderLayout } from './BuilderLayout'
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
  const { t } = useTranslation('commsNewsletter')
  const team = useNewsletterTeam()
  const settings = useNewsletterSettings()
  const templates = useNewsletterTemplates()
  const saveTemplate = useSaveNewsletterTemplate()
  const pictures = useNewsletterPictures()
  const { dictionary, words } = useBuilderWords(team.name)
  const config = useMemo(() => createBuilderConfig(words), [words])
  const [dialog, setDialog] = useState<'preview' | 'template' | null>(null)
  // The subject and preview text as the designer may have rewritten them here; the campaign page owns their fields.
  const updateCampaign = useUpdateNewsletterCampaign()
  const [meta, setMeta] = useState<BuilderMeta>({ previewText: campaign.previewText, subject: campaign.subject })
  const { mutate: writeMeta } = updateCampaign
  const onMeta = useCallback((patch: Partial<BuilderMeta>) => {
    setMeta((current) => ({ ...current, ...patch }))
    writeMeta({ id: campaign.id, patch })
  }, [campaign.id, writeMeta])
  // Puck takes its data once; what is on the canvas afterwards is Puck's own.
  const initial = useRef(campaign.content as Data)
  // Puck reports the email it was given once on opening; that is not a change to write. Both sides
  // go through the schema, so the comparison is of the email and not of the order its keys came in.
  const lastSeen = useRef(JSON.stringify(NewsletterEmailDocumentSchema.parse(campaign.content)))

  const canvas = useMemo<BuilderCanvas>(() => ({
    empty: document.content.length === 0,
    emptyHint: t('builder.emptyCanvas'),
    footer: words.footer,
    labels: { noPicture: t('builder.noPicture') },
    logoUrl: team.logoUrl,
    pictureUrl: pictures.urlFor,
    postalAddress: settings.data?.postalAddress ?? '',
    teamName: team.name,
  }), [document.content.length, pictures.urlFor, settings.data?.postalAddress, t, team.logoUrl, team.name,
    words.footer])

  const done = () => { void save.flush().then(onDone) }

  return (
    <BuilderCanvasProvider value={canvas}>
      <div className="nl-builder">
      <Puck
        config={config}
        data={initial.current}
        dictionary={dictionary}
        // The frame is the email: none of the admin's styles belong in it.
        iframe={{ enabled: true, syncHostStyles: false }}
        overrides={{ actionBar: BuilderActionBar }}
        onChange={(data) => {
          const parsed = NewsletterEmailDocumentSchema.safeParse(data)
          if (!parsed.success) return
          const seen = JSON.stringify(parsed.data)
          if (seen === lastSeen.current) return
          lastSeen.current = seen
          onChange(parsed.data)
        }}
      >
        <BuilderLayout
          campaignName={campaign.name}
          designer={(close) => (
            <BuilderDesigner campaignName={campaign.name} meta={meta} onClose={close} onMeta={onMeta} />
          )}
          initialDesignerOpen={initialDesignerOpen}
          onDone={done}
          onPreview={() => setDialog('preview')}
          onReload={onReload}
          onRetry={() => void save.flush()}
          onSaveTemplate={() => setDialog('template')}
          saveState={save.state}
          subject={meta.subject}
        />
      </Puck>
      </div>
      <EmailPreviewDialog
        email={{
          content: document, fromName: campaign.fromName, previewText: meta.previewText,
          senderAddress: campaign.sender?.address ?? null, subject: meta.subject,
        }}
        onClose={() => setDialog(null)}
        open={dialog === 'preview'}
        pictureUrl={pictures.urlFor}
      />
      <SaveTemplateDialog
        existingNames={(templates.data ?? []).map((template) => template.name)}
        onClose={() => setDialog(null)}
        onSave={(name) => { saveTemplate.mutate({ content: document, name }); setDialog(null) }}
        open={dialog === 'template'}
      />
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
