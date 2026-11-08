import type { FinanceNodePresentation, MockNode } from './mock-types'

const facts = (numericRows?: number[]): FinanceNodePresentation => ({ kind: 'facts', label: 'c0', value: 'c1', numericRows })
const table = (...numericColumns: string[]): FinanceNodePresentation => ({ kind: 'table', numericColumns, stack: true })

/** Explicit authored identities: a two-column history or line table is still a table. */
const presentations: Record<string, FinanceNodePresentation> = {
  table_604: facts([2]), table_1714: facts(), table_1985: facts([2]), table_1455: facts([0]),
  table_1884: facts([1, 2]), table_3281: facts([0, 1, 2]), table_2413: facts(), table_2414: facts(),
  table_1154: facts([0]), table_4064: facts([0]), table_1925: facts([0]),
  table_2030: facts([0, 1, 2]), table_2042: facts([0, 1, 2]), table_2448: facts(),
  table_2865: { kind: 'calendar' }, finance_calendar_days: { kind: 'calendar' },
  table_2599: table('c1'), table_2399: { kind: 'table', numericColumns: ['c3', 'c4', 'c5'], stack: false },
  table_1656: table(),
  table_3566: table('c2'), table_2123: table('c1', 'c2'), table_2765: table('c3'),
  table_2917: table('c1', 'c2'), table_2965: table('c1', 'c2', 'c3'), table_3490: table(),
  table_1459: table('c2'), table_3232: table(), table_3239: table('c2'), table_3245: table('c2'),
  table_3246: table('c2'), table_3241: table('c2'), table_3242: table('c2'),
  table_2244: table('c0', 'c1'), table_3251: table('c2'), table_3252: table('c2'),
  table_3483: table('c2'), table_1218: table('c1'), table_3238: table('c2'), table_3480: table('c2'),
  table_2419: table('c1', 'c2', 'c3'), table_3428: table('c1', 'c2', 'c3'),
  table_3432: table('c1', 'c2', 'c3'), table_3436: table('c1', 'c2', 'c3'),
  table_3440: table('c1', 'c2', 'c3'), table_3445: table('c1', 'c2', 'c3'),
  table_3410: table('c1', 'c2', 'c3'), table_3412: table('c1', 'c2', 'c3'),
  table_3414: table('c1', 'c2', 'c3'), table_3416: table('c1', 'c2', 'c3'),
  table_2095: table('c1', 'c2', 'c3'), table_3474: table('c1', 'c2', 'c3'), table_2454: table('c1'),
  table_436: table(), table_537: { kind: 'table', stack: false }, table_1363: table('c2'),
  table_3021: table(), table_3925: table('c1'), table_3931: table('c1'),
  table_3262: table('c2'), table_3263: table('c2'), table_3259: table('c2'), table_3260: table('c2'),
  table_694: table('c1'), table_688: table('c1'),
}

export const financeStructure = (node: MockNode): MockNode => node.presentation || !presentations[node.id]
  ? node : { ...node, presentation: presentations[node.id] }

export const financeActionTone = (node: MockNode): 'primary' | 'danger' | 'secondary' =>
  node.props?.variant === 'danger' ? 'danger' : node.props?.variant === 'primary' ? 'primary' : 'secondary'
