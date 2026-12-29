import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  emptyNewsletterDocument,
  type NewsletterCampaignSummary,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
  type NewsletterTemplate,
} from '@nessie/schemas'

import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { CardRadio } from '../../../shared/ChoiceGroup'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { DeleteTemplateDialog } from './CampaignDialogs'
import { DesignStore } from './designs/DesignStore'
import type { ChosenDesign } from './designs/DesignStorePane'
import { DesignThumbnail } from './designs/DesignThumbnail'
import { NEWSLETTER_DESIGN_COUNT } from './designs/registry'
import { EmailThumbnail } from './email/EmailThumbnail'
import { EmailWireframe } from './email/EmailWireframe'
import type { NewsletterLayout } from './email/layouts'

export const BLANK = 'blank'
export const PAST = 'past'
export const layoutKey = (id: string) => `layout:${id}`
export const designKey = (id: string) => `design:${id}`
export const templateKey = (id: string) => `template:${id}`

/** One starting point, drawn small: a label around a radio laid over it, so the card is what a person presses. */
const StartCard = ({ action, name, onSelect, picture, selected, value }: {
  /** A control that belongs to the card but is not the choice: a saved template's Delete. */
  action?: ReactNode
  name: string
  onSelect: () => void
  picture: ReactNode
  selected: boolean
  value: string
}) => (
  <div className="relative">
    <label
      className={[
        'relative isolate grid cursor-pointer justify-items-center gap-2 rounded-md border p-2 transition-colors',
        selected ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
          : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
      ].join(' ')}
    >
      <CardRadio checked={selected} name="start" onChange={onSelect} value={value} />
      {picture}
      <span className={`max-w-full truncate text-sm text-[color:var(--tx)] ${action ? 'px-8' : ''}`}>{name}</span>
    </label>
    {action ? <span className="absolute bottom-1 right-1">{action}</span> : null}
  </div>
)

const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{children}</div>

type Tab = 'designs' | 'layouts' | 'past' | 'saved'

export const DesignStoreDialog = ({ design, onClose, onLeave, onUse }: {
  design: ChosenDesign | null
  onClose: () => void
  onLeave: () => void
  onUse: (design: ChosenDesign) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <Dialog description={t('designs.storeLead')} onClose={onClose} open size="full" title={t('designs.title')}>
      <DesignStore initial={design ? { choice: design.choice, id: design.design.id } : null}
        onLeave={onLeave} onUse={onUse} />
    </Dialog>
  )
}

export type StartingPointsProps = {
  chosen: string
  disabled?: boolean
  /** The design somebody chose in the store, if any. */
  design: ChosenDesign | null
  layouts: readonly NewsletterLayout[]
  /** Opens the design store, a step of the dialog this sits in. */
  onBrowse: () => void
  onChoose: (value: string) => void
  onPastId: (id: string) => void
  /** The chosen past campaign as it was sent, to draw it. */
  past: { content: NewsletterEmailDocument; sent: NewsletterSendContext | null } | null
  pastCampaigns: readonly NewsletterCampaignSummary[]
  pastId: string
  templates: { failed: boolean; onRetry: () => void; saved: readonly NewsletterTemplate[] }
}

/**
 * What an email starts from, as Mailchimp's starting points are laid out:
 * Layouts — an arrangement with nothing in it yet, drawn as its shape, Blank
 * among them — then Nessie's designs and the team's saved templates, drawn as
 * themselves, and a past campaign to copy. The choice is one value across the
 * tabs (`useStartingPoint`), so looking at another tab never loses it. A saved
 * template can be deleted here, after it asks.
 */
export const StartingPoints = ({
  chosen, design, disabled, layouts, onBrowse, onChoose, onPastId, past, pastCampaigns, pastId, templates,
}: StartingPointsProps) => {
  const { t } = useTranslation('commsNewsletter')
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null)
  // The tab the current choice is on, so a person reopening the choice sees it.
  const [tab, setTab] = useState<Tab>(() => (chosen.startsWith('design:') ? 'designs'
    : chosen.startsWith('template:') ? 'saved' : chosen === PAST ? 'past' : 'layouts'))
  // A phone gets the short names, so the four stay a strip a thumb can reach.
  const tabs: Array<{ compactLabel?: string; count?: number; label: string; value: Tab }> = [
    { label: t('new.tabs.layouts'), value: 'layouts' },
    { label: t('new.tabs.designs'), value: 'designs' },
    ...(templates.saved.length > 0 || templates.failed
      ? [{
        compactLabel: t('new.tabs.savedShort'), count: templates.saved.length || undefined,
        label: t('new.yourTemplates'), value: 'saved' as const,
      }] : []),
    ...(pastCampaigns.length > 0
      ? [{ compactLabel: t('new.tabs.pastShort'), label: t('new.tabs.past'), value: 'past' as const }] : []),
  ]
  const shown = tabs.some((entry) => entry.value === tab) ? tab : 'layouts'
  const card = (value: string, name: string, picture: ReactNode, action?: ReactNode) => (
    <StartCard action={action} key={value} name={name}
      onSelect={() => value === PAST ? onPastId(pastId) : onChoose(value)} picture={picture}
      selected={chosen === value} value={value} />
  )

  return (
    <fieldset className="grid min-w-0 gap-3" disabled={disabled}>
      <legend className="form-field-label">{t('new.startFrom')}</legend>
      <TabBar ariaLabel={t('new.startFrom')} idPrefix="newsletter-start" items={tabs} onChange={setTab} value={shown} />
      <div className="grid gap-3" id={`newsletter-start-tabpanel-${shown}`} role="tabpanel">
        {shown === 'layouts' ? (
          <Grid>
            {card(BLANK, t('new.blank'), <EmailWireframe document={emptyNewsletterDocument()} />)}
            {layouts.map((layout) => card(
              layoutKey(layout.id), layout.name, <EmailWireframe document={layout.content} />,
            ))}
          </Grid>
        ) : shown === 'designs' ? (
          <div className="grid gap-3">
            <p className="text-sm text-[color:var(--tx2)]">{t('designs.lead')}</p>
            {design ? (
              <div className="flex flex-wrap items-center gap-3">
                {card(designKey(design.design.id), design.name,
                  <DesignThumbnail document={design.email.document} width={150} />)}
              </div>
            ) : null}
            <Button className="justify-self-start" onClick={onBrowse}>
              {design ? t('designs.browseAgain') : t('designs.browse', { count: NEWSLETTER_DESIGN_COUNT })}
            </Button>
          </div>
        ) : shown === 'saved' ? (
          <>
            <Grid>
              {templates.saved.map((template) => card(
                templateKey(template.id),
                template.name,
                <EmailThumbnail document={template.content} />,
                <button
                  aria-label={t('template.deleteNamed', { name: template.name })}
                  className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--danger-text)]"
                  onClick={() => setDeleting({ id: template.id, name: template.name })}
                  type="button"
                >
                  <Icon name="trash" size="sm" />
                </button>,
              ))}
            </Grid>
            {templates.failed ? (
              <p className="text-sm text-[color:var(--danger-text)]">
                {t('new.templatesFailed')}{' '}
                <button className="underline" onClick={templates.onRetry} type="button">{t('actions.retry')}</button>
              </p>
            ) : null}
          </>
        ) : (
          <>
            <Grid>
              {card(PAST, t('new.pastCampaign'), (
                <EmailThumbnail document={past?.content ?? emptyNewsletterDocument()} sent={past?.sent ?? null} />
              ))}
            </Grid>
            <FormField label={t('new.pastCampaignPick')}>
              <Select onChange={(event) => onPastId(event.target.value)} value={pastId}>
                {pastCampaigns.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </Select>
            </FormField>
          </>
        )}
      </div>
      <DeleteTemplateDialog onClose={() => setDeleting(null)} template={deleting} />
    </fieldset>
  )
}
