import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { financeInventory } from '../../../src/components/features/finance/finance-inventory.ts'
import { initialFinanceRecords } from '../../../src/components/features/finance/finance-records.ts'
import { projectFinanceRecords } from '../../../src/components/features/finance/finance-record-presentation.ts'
import { financePresentation } from '../../../src/components/features/finance/mock-presentation.ts'
import { financeRoutePresentations } from '../../../src/components/features/finance/finance-task-routes.ts'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const desktop = read('../../../src/components/features/finance/data/desktop.json')
const mobile = read('../../../src/components/features/finance/data/mobile.json')
const defaults = read('../../../src/components/features/finance/data/manifest.json').defaults
const groups = read('../../../../docs/testing/finance-mock/completeness-20261107/layout/assignments.json').groups
const ids = groups.filter(group => ['13', '14'].includes(group.id)).flatMap(group => group.ids)
const views = []
for (const phone of [false, true]) {
  const screens = financeInventory(desktop, phone ? mobile : undefined)
  const session = { state: defaults, fields: {}, savedFields: {}, epoch: 1, menuScreen: 'overview',
    records: initialFinanceRecords() }
  for (const id of ids) {
    const screen = screens[`${phone ? 'm_' : ''}${id}`]
    const projection = projectFinanceRecords(screen, id, session, screens)
    const presentation = financePresentation(projection)
    views.push({ id, phone, route: financeRoutePresentations[id], content: presentation.content,
      context: projection.context, help: presentation.help })
  }
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
writeFileSync(resolve(process.env.FINANCE_EVIDENCE_DIR, 'current-source-inspection.json'), JSON.stringify({
  revision: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), status: git('status', '--porcelain'), views,
}, null, 2))
console.log(`${views.length} responsive assigned projections inspected`)
