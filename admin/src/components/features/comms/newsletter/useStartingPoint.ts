import { useState } from 'react'
import type {
  NewsletterCampaignStart,
  NewsletterCampaignSummary,
  NewsletterEmailDocument,
} from '@nessie/schemas'

import { useNewsletterCampaign, useNewsletterTemplates } from '../../../../facades/comms-newsletter/hooks'
import { useNewsletterLayouts } from './email/layouts'
import { useNewsletterPresets } from './email/presets'
import { BLANK, PAST, layoutKey, presetKey, templateKey, type StartingPointsProps } from './StartingPoints'

/**
 * One choice of starting point (`StartingPoints`), for the two places it is
 * made: New campaign, which asks the server to start the campaign from it,
 * and a draft's first Write the email, which writes the email itself.
 */
export const useStartingPoint = (pastCampaigns: readonly NewsletterCampaignSummary[]) => {
  const layouts = useNewsletterLayouts()
  const presets = useNewsletterPresets()
  const templates = useNewsletterTemplates()
  const [start, setStart] = useState(BLANK)
  const [pastId, setPastId] = useState(pastCampaigns[0]?.id ?? '')
  const past = useNewsletterCampaign(pastId || null)
  const saved = templates.data ?? []
  // A template deleted while it was the choice leaves nothing chosen but Blank.
  const chosen = start.startsWith('template:') && !saved.some((row) => templateKey(row.id) === start) ? BLANK : start
  const written = (): NewsletterEmailDocument | null =>
    [...layouts.map((row) => ({ content: row.content, key: layoutKey(row.id) })),
      ...presets.map((row) => ({ content: row.content, key: presetKey(row.id) }))]
      .find((row) => row.key === chosen)?.content ?? null
  const template = () => saved.find((row) => templateKey(row.id) === chosen) ?? null

  const props: StartingPointsProps = {
    chosen,
    layouts,
    onChoose: setStart,
    onPastId: setPastId,
    past: past.data ? { content: past.data.content, sent: past.data.sendContext } : null,
    pastCampaigns,
    pastId,
    presets,
    templates: { failed: templates.isError, onRetry: () => void templates.refetch(), saved },
  }
  return {
    /** Blank: nothing to write, the builder opens on an empty email. */
    blank: chosen === BLANK,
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
