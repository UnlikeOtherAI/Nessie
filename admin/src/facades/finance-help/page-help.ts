import type { HelpText, PageHelp } from '../page-help/model'
import { financeHelpModel } from './model'
import type { FinanceHelpPageId } from './pages'

/** One Finance page's help in the shape of every other page's. `t` takes `namespace:path`. */
export const financePageHelp = (page: FinanceHelpPageId, t: HelpText): PageHelp => {
  const { groups, summary, title } = financeHelpModel(page, t)
  return {
    passages: [{ title, text: [summary] }, ...groups.map(group =>
      ({ title: group.title, terms: group.facts.map(({ label, value }) => ({ term: label, meaning: value })) }))],
    guide: 'https://nessie.works/docs/clients#team-finance',
  }
}
