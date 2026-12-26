import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/models-and-cost: a tutorial for an organisation owner or admin who
// compares model levels, limits the expensive ones, sets one agent's level and
// finds what limits and records spending. Credit budgets never stop work.

const tags = linkTags({
  access: '/docs/ai-models#who-can-choose-a-level',
  budgets: '/docs/billing#credit-budgets',
  firstAgent: '/docs/first-agent',
  levels: '/docs/ai-models#levels',
  ownModel: '/docs/own-ai-model',
  setUp: '/docs/billing#set-up-billing',
  thinking: '/docs/agents#thinking',
  topUp: '/docs/billing#top-up-credits',
  whoBills: '/docs/billing#who-can-see-billing',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'compare-what-levels-cost', key: 'prices' },
  { id: 'limit-the-expensive-levels', key: 'limit' },
  { id: 'choose-a-level-for-an-agent', key: 'agent' },
  { id: 'set-what-limits-spending', key: 'ceiling' },
  { id: 'find-what-was-used', key: 'usage' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const ModelsAndCostTutorialPage = () => {
  const copy = useCopy('modelsAndCostTutorial')
  return <GuideSections copy={copy} sections={sections} tags={tags} />
}
