import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TABLE_FIXED_LIMITS,
  TableChangeDetailSchema,
  TableRefusalSchema,
  TableTypeChangePreviewSchema,
} from '../team-data.js'

// Row ids in the type-change preview and in the `required` and `unique`
// refusals, added to the contract after F began (build.md).

const ids = (count: number) => Array.from({ length: count }, (_, index) => `row-${index}`)

describe('row ids beside a column change', () => {
  it('a type-change preview names up to 100 rows that would be emptied', () => {
    const preview = {
      columnId: '0f8fad5b-d9cb-469f-a165-70867728950e', toKind: 'integer', rowsChecked: 140, unconvertible: 120,
      examples: ['twelve', 'n/a'], rowIds: ids(TABLE_FIXED_LIMITS.maxExampleRowIds),
    }
    assert.ok(TableTypeChangePreviewSchema.parse(preview))
    assert.equal(TableTypeChangePreviewSchema.safeParse({ ...preview, rowIds: ids(101) }).success, false)
    const withoutIds = Object.fromEntries(Object.entries(preview).filter(([key]) => key !== 'rowIds'))
    assert.equal(TableTypeChangePreviewSchema.safeParse(withoutIds).success, false)
  })

  it('the required and unique refusals carry the rows behind their count', () => {
    assert.ok(TableRefusalSchema.parse({ code: 'empty_required_cells', path: '/required',
      message: '3 rows have no value in this column.', count: 3, rowIds: ids(3) }))
    assert.ok(TableRefusalSchema.parse({ code: 'repeated_values', path: '/unique',
      message: 'Some values repeat.', count: 4, examples: ['a@b.cz'], rowIds: ids(4) }))
    assert.equal(TableRefusalSchema.safeParse({ code: 'repeated_values', path: '/unique', message: 'x',
      rowIds: ids(101) }).success, false)
  })

  it('a history entry keeps every row a call named, up to 500', () => {
    assert.ok(TableChangeDetailSchema.parse({ rowIds: ids(TABLE_FIXED_LIMITS.maxRowsPerWrite) }))
    assert.equal(TableChangeDetailSchema.safeParse({ rowIds: ids(501) }).success, false)
  })
})
