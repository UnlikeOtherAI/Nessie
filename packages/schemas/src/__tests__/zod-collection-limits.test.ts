import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import type * as Zod3 from 'zod/v3'
import type * as Zod4 from 'zod/v4'

// Exercise the package selected by each workspace consumer, including its compatibility exports.
const consumers = [
  { manifest: '../../package.json', major: 3 },
  { manifest: '../../../../executor/packages/t3-session-source/package.json', major: 4 },
]

for (const { manifest, major } of consumers) {
  const require = createRequire(new URL(manifest, import.meta.url))
  const pkg = require('zod/package.json')
  assert.equal(Number(pkg.version.split('.')[0]), major)

  for (const mode of ['import', 'require']) {
    async function load(entry: '.' | './v3' | './v4') {
      if (mode === 'require') return require(entry === '.' ? 'zod' : 'zod/' + entry.slice(2))
      const packageDir = dirname(require.resolve('zod/package.json'))
      return import(pathToFileURL(join(packageDir, pkg.exports[entry].import)).href)
    }

    for (const entry of major === 3 ? ['.', './v3'] as const : ['./v3'] as const) {
      test(`Zod ${major} ${entry} ${mode} honors v3 collection limits before parsing children`, async () => {
        const z: typeof Zod3 = await load(entry)
        let visits = 0
        const item = z.number().transform(n => {
          visits++
          return n + 1
        })
        const cases = [
          [z.array(item).max(1, 'limit'), [1, 2]],
          [z.array(item).length(1, 'limit'), [1, 2]],
          [z.set(item).max(1, 'limit'), new Set([1, 2])],
        ] as const

        for (const [schema, input] of cases) {
          for (const result of [schema.safeParse(input), await schema.safeParseAsync(input)]) {
            assert.equal(result.success, false)
            assert.deepEqual(result.error.issues.map(i => [i.code, i.message]), [['too_big', 'limit']])
          }
        }
        const tuple = z.tuple([item])
        assert.equal(tuple.safeParse([1, 2]).error?.issues[0]?.code, 'too_big')
        assert.equal((await tuple.safeParseAsync([1, 2])).error?.issues[0]?.code, 'too_big')
        assert.equal(visits, 0)
        assert.deepEqual(z.array(item).max(1).parse([1]), [2])
        assert.deepEqual(await z.set(item).size(1).parseAsync(new Set([1])), new Set([2]))
        assert.deepEqual(tuple.rest(item).parse([1, 2]), [2, 3])
        assert.deepEqual(await z.array(z.number().transform(async n => n + 1)).parseAsync([1, 2]), [2, 3])
        assert.equal(z.array(item).length(2).safeParse([1]).error?.issues[0]?.code, 'too_small')
      })
    }

    test(`Zod ${major} ./v4 ${mode} honors leading collection limits and check order`, async () => {
      const z: typeof Zod4 = await load('./v4')
      let visits = 0
      const item = z.number().transform(n => {
        visits++
        return n + 1
      })
      const cases = [
        [z.array(item).max(1), [1, 2]],
        [z.array(item).length(1), [1, 2]],
        [z.set(item).size(1), new Set([1, 2])],
        [z.map(item, item).check(z.maxSize(1)), new Map([[1, 1], [2, 2]])],
      ] as const
      for (const [schema, input] of cases) {
        for (const result of [schema.safeParse(input), await schema.safeParseAsync(input)]) {
          assert.equal(result.success, false)
          assert.deepEqual(result.error.issues.map(i => i.code), ['too_big'])
        }
      }
      assert.equal(visits, 0)
      assert.deepEqual(z.array(item).max(1).parse([1]), [2])
      assert.deepEqual(await z.array(item).overwrite(items => items.slice(0, 1)).max(1).parseAsync([1, 2]), [2])
    })
  }
}
