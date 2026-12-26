import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { OUTREACH_LIMITS, type MessageTemplate, type OutreachChannel } from '@nessie/schemas'

import { useOutreachTemplate, useUpdateOutreachTemplate } from '../../../../facades/comms-outreach-templates/hooks'
import { useTitleRename } from '../../../../hooks/useTitleRename'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody, Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { languageName } from '../LanguagePicker'
import { FieldsSection } from './FieldsSection'
import { SubmitForApprovalDialog } from './SubmitForApprovalDialog'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { useTemplateRefusal } from './template-errors'
import { variantGrid, whatsAppTemplateSenders, whatsAppTemplateStanding } from './template-model'
import { TranslateVariantDialog } from './TranslateVariantDialog'
import { VariantDialog } from './VariantDialog'
import { VariantTable, type VariantAction } from './VariantTable'

type Open = VariantAction | { kind: 'new'; channel: OutreachChannel } | { kind: 'archive' } | null

/** Archive a template: it leaves the team's active list; batches already started keep their messages. */
const ArchiveTemplateDialog = ({ onArchived, onClose, open, template }: {
  onArchived: () => void
  onClose: () => void
  open: boolean
  template: Pick<MessageTemplate, 'id' | 'name'>
}) => {
  const { t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const archive = useUpdateOutreachTemplate()
  const [error, setError] = useState('')
  return (
    <ConfirmDialog
      body={(
        <>
          <p>{t('archive.body')}</p>
          {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        </>
      )}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.archive')}
      destructive
      onCancel={() => { setError(''); onClose() }}
      onConfirm={() => {
        setError('')
        archive.mutateAsync({ id: template.id, patch: { archived: true } })
          .then(onArchived)
          .catch((failure: unknown) => setError(refusal(failure, t('archive.failed'))))
      }}
      open={open}
      pending={archive.isPending}
      title={t('archive.title', { name: template.name })}
    />
  )
}

/**
 * One template: what it is for, the fields its wording may use, and its
 * wording a channel at a time — a row per language. WhatsApp wording carries
 * where Meta stands on it, with Submit for approval on a draft; any wording
 * can be translated into a language it lacks. The title row is the team's own
 * name for it, renamed where it stands.
 */
const TemplateBody = ({ canWrite, onBack, template }: {
  canWrite: boolean
  onBack: () => void
  template: MessageTemplate
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const update = useUpdateOutreachTemplate()
  const archived = template.archivedAt !== null
  const writable = canWrite && !archived
  const title = useTitleRename(template.name, (name) => update.mutateAsync({ id: template.id, patch: { name } }))
  const [open, setOpen] = useState<Open>(null)
  const [restoreError, setRestoreError] = useState('')
  const grid = variantGrid(template)
  const standing = whatsAppTemplateStanding([template])
  const endpoints = useCommsEndpoints()
  const submittable = whatsAppTemplateSenders(endpoints.data?.endpoints ?? []).length > 0
  // Without a channel to submit through, a WhatsApp wording is only ever put into a reply.
  const lead = (channel: OutreachChannel) =>
    t(channel === 'whatsapp' && endpoints.data && !submittable ? 'grid.lead.whatsappReplies' : `grid.lead.${channel}`)
  const cellFor = (action: Open) => (action && action.kind !== 'new' && action.kind !== 'archive' ? action.cell : null)
  const actions: PageHeaderAction[] = !canWrite ? [] : archived
    ? [{
      id: 'restore',
      label: t('actions.restore'),
      onSelect: () => {
        setRestoreError('')
        update.mutateAsync({ id: template.id, patch: { archived: false } })
          .catch((failure: unknown) => setRestoreError(refusal(failure, t('archive.restoreFailed'))))
      },
      primary: true,
      priority: 100,
    }]
    : [{
      id: 'more',
      items: [{ id: 'archive', label: t('actions.archive'), onSelect: () => setOpen({ kind: 'archive' }) }],
      kind: 'menu',
      label: t('actions.more'),
      priority: 10,
    }]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} onBack={onBack}
        rename={writable ? { label: t('page.rename'), maxLength: OUTREACH_LIMITS.nameCharacters, onRename: title.rename }
          : undefined}
        title={title.name} />
      <PageBody className="gap-6">
        {archived ? <Notice tone="warning">{t('archive.archivedNotice')}</Notice> : null}
        {restoreError ? <Notice role="alert" tone="danger">{restoreError}</Notice> : null}
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Pill height="control" radius="chip" tone={template.purpose === 'marketing' ? 'accent' : 'muted'}
            uppercase={false}>{t(`purpose.${template.purpose}`)}</Pill>
          <span>{t(`page.purposeLine.${template.purpose}`)}</span>
          <span aria-hidden="true">·</span>
          <span>{t('page.writtenIn', { language: languageName(template.defaultLanguage, i18n.language) })}</span>
          <SaveStatus error={title.autosave.error ? refusal(title.autosave.error, t('page.renameFailed')) : null}
            onRetry={title.autosave.retry} state={title.autosave.state} />
        </div>
        {grid.map(({ cells, channel }) => (
          <Section
            actions={writable ? (
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setOpen({ channel, kind: 'new' })} type="button">
                {cells.length === 0 ? t('grid.write', { channel: t(`channels.${channel}`) }) : t('grid.addLanguage')}
              </button>
            ) : undefined}
            description={channel === 'whatsapp' && standing.waiting > 0
              ? t('grid.waiting', { count: standing.waiting }) : lead(channel)}
            key={channel}
            title={t(`channels.${channel}`)}
          >
            {cells.length > 0
              ? <VariantTable canSubmitForApproval={submittable} canWrite={writable} cells={cells} channel={channel} onAction={setOpen}
                sourceLanguage={template.defaultLanguage} />
              : <p className="text-sm text-[color:var(--tx3)]">{t('grid.none', { channel: t(`channels.${channel}`) })}</p>}
          </Section>
        ))}
        <FieldsSection canWrite={writable} template={template} />
      </PageBody>
      {open?.kind === 'new' || open?.kind === 'edit' ? (
        <VariantDialog canWrite={writable} cell={cellFor(open)} channel={open.kind === 'new' ? open.channel : open.cell.channel}
          onClose={() => setOpen(null)} template={template} />
      ) : null}
      {open?.kind === 'translate' ? (
        <TranslateVariantDialog cell={open.cell} onClose={() => setOpen(null)} template={template} />
      ) : null}
      {open?.kind === 'submit' ? (
        <SubmitForApprovalDialog onClose={() => setOpen(null)} template={template} variant={open.cell.current} />
      ) : null}
      <ArchiveTemplateDialog
        onArchived={() => { setOpen(null); onBack() }}
        onClose={() => setOpen(null)}
        open={open?.kind === 'archive'}
        template={template}
      />
    </div>
  )
}

/** A template that is not the team's, or was archived and is gone, is simply not there. */
export const TemplateScreen = ({ canWrite, onBack, templateId }: {
  canWrite: boolean
  onBack: () => void
  templateId: string
}) => {
  const { t } = useTranslation('outreachTemplates')
  const template = useOutreachTemplate(templateId)
  if (!template.data) {
    const gone = template.error instanceof ApiClientError && template.error.status === 404
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader onBack={onBack} title={t('page.fallbackTitle')} />
        <PageBody>
          {gone ? <EmptyState>{t('page.notFound')}</EmptyState> : (
            <QueryState errorLabel={t('page.loadFailed')} loadingLabel={t('page.loading')} query={template}>
              {() => null}
            </QueryState>
          )}
        </PageBody>
      </div>
    )
  }
  // A template opened after another has its own dialogs to hold: nothing typed into one may land in the next.
  return <TemplateBody canWrite={canWrite} key={template.data.id} onBack={onBack} template={template.data} />
}
