import { useState } from 'react'
import type {
  NewsletterCampaignStart,
  NewsletterCampaignSummary,
  NewsletterEmailDocument,
} from '@nessie/schemas'

import { useNewsletterCampaign, useNewsletterTemplates } from '../../../../facades/comms-newsletter/hooks'
import type { ChosenDesign } from './designs/DesignStorePane'
import { useNewsletterLayouts } from './email/layouts'
import { pastCampaignChoice } from './newsletter-model'
import { BLANK, PAST, designKey, layoutKey, templateKey, type StartingPointsProps } from './StartingPoints'

/**
 * One choice of starting point (`StartingPoints`), for the two places it is
 * made: New campaign, which asks the server to start the campaign from it,
 * and a draft's first Write the email, which writes the email itself.
 */
export const useStartingPoint = (pastCampaigns: readonly NewsletterCampaignSummary[]) => {
  const layouts = useNewsletterLayouts()
  const templates = useNewsletterTemplates()
  const [start, setStart] = useState(BLANK)
  // The design somebody left the store with, and whether the store is the step on screen.
  const [design, setDesign] = useState<ChosenDesign | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [pickedPastId, setPickedPastId] = useState('')
  const { id: pastId, missing } = pastCampaignChoice(pastCampaigns, pickedPastId)
  const pastMissing = start === PAST && missing
  const past = useNewsletterCampaign(pastId || null)
  const saved = templates.data ?? []
  // A template deleted while it was the choice leaves nothing chosen but Blank.
  const templateMissing = start.startsWith('template:') && !saved.some((row) => templateKey(row.id) === start)
  const chosen = pastMissing ? '' : templateMissing ? BLANK : start
  const written = (): NewsletterEmailDocument | null => {
    if (design && chosen === designKey(design.design.id)) return design.email.document
    return layouts.map((row) => ({ content: row.content, key: layoutKey(row.id) }))
      .find((row) => row.key === chosen)?.content ?? null
  }
  const template = () => saved.find((row) => templateKey(row.id) === chosen) ?? null

  const props: StartingPointsProps = {
    chosen,
    design,
    layouts,
    onBrowse: () => setBrowsing(true),
    onChoose: setStart,
    onPastId: (id) => { setPickedPastId(id); setStart(PAST) },
    past: past.data ? { content: past.data.content, sent: past.data.sendContext } : null,
    pastCampaigns,
    pastId,
    templates: { failed: templates.isError, onRetry: () => void templates.refetch(), saved },
  }
  return {
    /** The design store is the step on screen. */
    browsing,
    /** The design chosen, while it is the starting point: its subject and preview text go with its email. */
    design: design && chosen === designKey(design.design.id) ? design : null,
    /** Leaves the store without choosing. */
    stopBrowsing: () => setBrowsing(false),
    /** Leaves the store with a design, which becomes the starting point. */
    useDesign: (next: ChosenDesign) => {
      setDesign(next)
      setStart(designKey(next.design.id))
      setBrowsing(false)
    },
    /** Blank: nothing to write, the builder opens on an empty email. */
    blank: chosen === BLANK,
    pastMissing,
    /** The email itself, for a campaign that exists; null for Blank, or a past campaign not read yet. */
    content: (): NewsletterEmailDocument | null => {
      if (chosen === PAST) return past.data?.content ?? null
      return written() ?? template()?.content ?? null
    },
    props,
    /** What a new campaign is started from: Nessie's own written here, the team's copied by the server. */
    start: (): NewsletterCampaignStart => {
      if (chosen === PAST && pastId) return { campaignId: pastId, kind: 'campaign' }
      const content = written()
      if (content) return { content, kind: 'content' }
      const chosenTemplate = template()
      return chosenTemplate ? { kind: 'template', templateId: chosenTemplate.id } : { kind: 'blank' }
    },
  }
}
