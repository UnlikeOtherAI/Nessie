import type { TFunction } from 'i18next'
import {
  AGENT_STORE_ITEM_GROUPS,
  agentStoreItemGroup,
  type AgentListingAppNeed,
  type AgentListingCounts,
  type AgentListingDetail,
  type AgentListingItemSummary,
  type AgentStoreItemGroup,
  type AgentStoreMemoryKind,
} from '@nessie/schemas'

/**
 * How a listing's page arranges what the server sent: which tabs it offers,
 * the rows of "What it comes with", and its items in their reading order.
 */

export const LISTING_TABS = ['about', 'inside', 'checks', 'versions', 'manage'] as const
export type ListingTab = (typeof LISTING_TABS)[number]

/** Manage is offered only to somebody who may manage the listing. */
export const listingTabs = (listing: Pick<AgentListingDetail, 'manage'>): ListingTab[] =>
  LISTING_TABS.filter((tab) => tab !== 'manage' || listing.manage !== null)

/** The groups a reader can open What's inside on — `listing` is not content. */
export const LISTING_GROUPS = AGENT_STORE_ITEM_GROUPS.filter((group) => group !== 'listing')
export type ListingGroup = (typeof LISTING_GROUPS)[number]

export const isListingGroup = (value: string | null): value is ListingGroup =>
  value !== null && (LISTING_GROUPS as readonly string[]).includes(value)

export type ComesWithRow = {
  count: number | null
  group: ListingGroup
  kind: 'instructions' | 'documents' | 'procedures' | 'examples' | 'lessons' | 'checklists' | 'schedules'
}

/** One row per kind the version holds. Instructions are always there and carry no count. */
export const comesWithRows = (counts: AgentListingCounts): ComesWithRow[] => {
  const rows: ComesWithRow[] = [
    { count: null, group: 'instructions', kind: 'instructions' },
    { count: counts.documents, group: 'documents', kind: 'documents' },
    { count: counts.procedures, group: 'learned', kind: 'procedures' },
    { count: counts.examples, group: 'learned', kind: 'examples' },
    { count: counts.lessons, group: 'learned', kind: 'lessons' },
    { count: counts.checklists, group: 'checklists', kind: 'checklists' },
    { count: counts.schedules, group: 'schedules', kind: 'schedules' },
  ]
  return rows.filter((row) => row.count === null || row.count > 0)
}

/** What it learned is read under three sub-headings; templates sit with examples. */
export type LearnedSection = 'procedures' | 'examples' | 'lessons'

const LEARNED_SECTION: Record<AgentStoreMemoryKind, LearnedSection> = {
  example: 'examples',
  experience: 'lessons',
  procedure: 'procedures',
  template: 'examples',
}

export const LEARNED_SECTIONS: readonly LearnedSection[] = ['procedures', 'examples', 'lessons']

export const learnedSection = (item: Pick<AgentListingItemSummary, 'memoryKind'>): LearnedSection =>
  item.memoryKind ? LEARNED_SECTION[item.memoryKind] : 'procedures'

export type GroupedItems<TItem> = { group: AgentStoreItemGroup; items: TItem[] }

/**
 * Items in their groups, in the fixed group order, each group in its items'
 * own order. A group with nothing in it is left out.
 */
export const groupItems = <TItem extends Pick<AgentListingItemSummary, 'kind' | 'position'>>(
  items: readonly TItem[],
): GroupedItems<TItem>[] =>
  AGENT_STORE_ITEM_GROUPS
    .map((group) => ({
      group,
      items: items
        .filter((item) => agentStoreItemGroup(item.kind) === group)
        .sort((left, right) => left.position - right.position),
    }))
    .filter((entry) => entry.items.length > 0)

export function listingItemCopy(t: TFunction<'agentStore'>) {
  const groupLabel: Record<AgentStoreItemGroup, string> = {
    checklists: t('listing.groupChecklists'),
    documents: t('listing.groupDocuments'),
    instructions: t('listing.groupInstructions'),
    learned: t('listing.groupLearned'),
    listing: t('publish.groupListing'),
    schedules: t('listing.groupSchedules'),
  }
  const sectionLabel: Record<LearnedSection, string> = {
    examples: t('listing.learnedExamples'),
    lessons: t('listing.learnedLessons'),
    procedures: t('listing.learnedProcedures'),
  }
  const detail = (item: AgentListingItemSummary): string | null => {
    if (item.kind === 'identity') return t('listing.kindIdentity')
    if (item.kind === 'working_rules') return t('listing.kindWorkingRules')
    if (item.kind === 'document' && item.documentRole) {
      const role = {
        example: t('listing.roleExample'),
        experience: t('listing.roleExperience'),
        knowledge: t('listing.roleKnowledge'),
        procedure: t('listing.roleProcedure'),
        template: t('listing.roleTemplate'),
      }[item.documentRole]
      return item.folder ? `${role} · ${item.folder}` : role
    }
    return null
  }
  return { groupLabel, sectionLabel, detail }
}

export function listingAboutCopy(t: TFunction<'agentStore'>) {
  const rowLabel: Record<ComesWithRow['kind'], string> = {
    checklists: t('listing.comesChecklists'),
    documents: t('listing.comesDocuments'),
    examples: t('listing.comesExamples'),
    instructions: t('listing.comesInstructions'),
    lessons: t('listing.comesLessons'),
    procedures: t('listing.comesProcedures'),
    schedules: t('listing.comesSchedules'),
  }
  const appState: Record<AgentListingAppNeed['state'], string> = {
    connectable: t('listing.appConnectable'),
    connected: t('listing.appConnected'),
    unavailable: t('listing.appUnavailable'),
  }
  return { rowLabel, appState }
}
