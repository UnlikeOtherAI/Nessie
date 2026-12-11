import { useTranslation } from 'react-i18next'
import type { EntityCard, EntityRef } from '@nessie/schemas'

import { useRelatedGroup } from '../../facades/related/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { EntityPill } from '../primitives/EntityPill'
import { SectionLabel } from '../primitives/SectionLabel'

/**
 * What is connected to one thing, on the screen where somebody is standing
 * (docs/plans/2026-12-09-nessie-ontology/surfaces.md → "Two components"). A
 * document's tickets, a customer's tickets and a ticket's "Presented in" are
 * this one component: a placement names the thing and the groups, and nothing
 * else. The cards, their destinations and their order are the server's, so no
 * placement formats a card or looks up a parent.
 *
 * No counts, and no empty group: a group draws only when it holds a card the
 * viewer may open. "Show more" appears only when the server said a further
 * admitted row exists.
 */
export const RelatedPanel = ({ seed, groups }: { seed: EntityRef; groups: readonly string[] }) => (
  <section className="grid gap-1 border-t border-[color:var(--sep)] pt-2" data-testid="related-panel">
    {groups.map((groupId) => <RelatedGroupSection groupId={groupId} key={groupId} seed={seed} />)}
  </section>
)

const RelatedGroupSection = ({ groupId, seed }: { groupId: string; seed: EntityRef }) => {
  const { t } = useTranslation('related')
  const { t: tp } = useTranslation('projects')
  const navigate = useOpenRoute()
  const group = useRelatedGroup(seed, groupId)
  const first = group.first
  if (group.isLoading || (group.isError && !first)) return null
  if (!first || first.state === 'not_offered' || first.state === 'empty') return null
  if (first.state === 'unavailable') {
    return <p className="px-2 text-xs text-[color:var(--tx3)]" data-testid={`related-${groupId}-unavailable`}>{t('unavailable')}</p>
  }
  // A ticket's state is its status token; the board's own words for it are the ones shown here too.
  const stateLabel = (card: EntityCard) => (card.ref.kind === 'ticket' && card.state
    ? tp(`task.status.${card.state}`, { defaultValue: card.state.replace(/_/g, ' ') }) : null)
  return (
    <div className="grid gap-0.5" data-testid={`related-${groupId}`}>
      <SectionLabel size="2xs">{t(first.labelKey)}</SectionLabel>
      {group.cards.map((card) => (
        <EntityPill
          card={card}
          data-testid={`related-card-${card.ref.kind}`}
          key={`${card.ref.kind}:${card.ref.id}`}
          onOpen={() => card.destination && void navigate(card.destination)}
          stateLabel={stateLabel(card)}
        />
      ))}
      {group.more ? (
        <button
          className="self-start rounded-md px-2 py-1 text-xs text-[color:var(--lnk)] hover:underline"
          disabled={group.isFetchingMore}
          onClick={group.fetchMore}
          type="button"
        >
          {t(`more.${groupId}`)}
        </button>
      ) : null}
    </div>
  )
}
