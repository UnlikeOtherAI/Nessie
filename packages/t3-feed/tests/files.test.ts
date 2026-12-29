import assert from 'node:assert/strict'
import test from 'node:test'
import { Changes, FileTree, wordsFor } from '../src/index'

const tree = new FileTree([
  { path: 'README.md', kind: 'file' }, { path: 'node_modules', kind: 'directory', ignored: true },
  { path: 'src/item10.ts', kind: 'file' }, { path: 'src/item2.ts', kind: 'file' },
  { path: 'src/pages/login.tsx', kind: 'file' },
])
const drawn = (open: string[], find?: string) => tree.lines(new Set(open), find)
  .map(({ depth, name, open: unfolded }) =>
    '  '.repeat(depth) + name + (unfolded === undefined ? '' : unfolded ? ' v' : ' >'))

test('folders come first, and unfold one at a time', () => {
  assert.deepEqual(drawn([]), ['node_modules', 'src >', 'README.md'])
  assert.deepEqual(drawn(['src']), ['node_modules', 'src v', '  pages >', '  item2.ts', '  item10.ts', 'README.md'])
  assert.deepEqual(tree.lines(new Set()).map(({ icon, ignored }) => [icon, ignored]), [
    [undefined, true], [undefined, undefined], ['markdown', undefined],
  ])
})

test('a search shows what it finds with the folders on the way', () => {
  assert.deepEqual(drawn([], ' LOGIN'), ['src v', '  pages v', '    login.tsx'])
  assert.deepEqual(drawn([], 'nothing'), [])
})

const diff = `diff --git a/src/total.ts b/src/total.ts
index 1..2 100644
--- a/src/total.ts
+++ b/src/total.ts
@@ -4,3 +4,4 @@ export const total = () => {
 const lines = read()
-return sum
+const sum = add(lines)
+return sum - discount
 }
diff --git a/old.md b/old.md
deleted file mode 100644
--- a/old.md
+++ /dev/null
@@ -1 +0,0 @@
---- was a rule
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
diff --git "a/p\\305\\231ehled.md" "b/p\\305\\231ehled.md"
--- "a/p\\305\\231ehled.md"
+++ "b/p\\305\\231ehled.md"
@@ -1 +1 @@
-a
+b
diff --git a/one name.ts b/other name.ts
similarity index 100%
rename from one name.ts
rename to other name.ts
`

test('a change is read file by file', async () => {
  const words = await wordsFor('en')
  const changes = new Changes(diff)
  assert.deepEqual(changes.list({}, words).map(({ id, added, removed, lines }) => [id, added, removed, lines]), [
    ['src/total.ts', 2, 1, undefined], ['old.md', 0, 1, undefined], ['logo.png', 0, 0, undefined],
    ['přehled.md', 1, 1, undefined], ['other name.ts', 0, 0, undefined],
  ])
  const [file] = changes.list({ 'src/total.ts': 4 }, words)
  assert.deepEqual([file?.name, file?.folder, file?.more], ['total.ts', 'src', 'Show 2 more'])
  assert.deepEqual(file?.lines, [
    { kind: 'gap', text: 'export const total = () => {' }, { kind: 'same', text: 'const lines = read()', at: 4 },
    { kind: 'removed', text: 'return sum', at: 5 }, { kind: 'added', text: 'const sum = add(lines)', at: 5 },
  ])
  assert.deepEqual(new Changes('').list({}, words), [])
})
