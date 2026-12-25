import assert from 'node:assert/strict'
import test from 'node:test'
import { problemsOf, STORES, usesIn, WAYS } from './lint-person-stores.mjs'

test('a line that opens storage counts, in each of the three languages', () => {
  assert.equal(usesIn('a.swift', 'let kept = UserDefaults.standard\n@AppStorage("order") private var order = ""'), 2)
  assert.equal(usesIn('a.kt', 'File(context.noBackupFilesDir, "drafts")\ncontext.getSharedPreferences("menu", 0)'), 2)
  assert.equal(usesIn('a.ts', "import AsyncStorage from '@react-native-async-storage/async-storage'"), 1)
  assert.equal(usesIn('a.tsx', "import { File } from 'expo-file-system'"), 1)
})

test('a comment, a test, a folder that is emptied whole and another language do not', () => {
  assert.equal(usesIn('a.swift', '  // UserDefaults keeps nothing here\n/// UserDefaults\n * UserDefaults'), 0)
  assert.equal(usesIn('a.test.ts', 'AsyncStorage.getItem'), 0)
  assert.equal(usesIn('a.kt', 'File(context.cacheDir, "opened")'), 0)
  assert.equal(usesIn('a.swift', 'FileManager.default.temporaryDirectory'), 0)
  assert.equal(usesIn('a.py', 'UserDefaults'), 0)
})

test('a store that is new, has grown, has gone or has no way out fails', () => {
  const list = [['known.swift', 1, 'person'], ['gone.swift', 1, 'device'], ['odd.swift', 1, 'somehow']]
  const problems = problemsOf(new Map([['known.swift', 2], ['new.kt', 1], ['odd.swift', 1]]), list)
  assert.equal(problems.length, 4)
  for (const file of ['known.swift opens', 'new.kt keeps', 'gone.swift keeps nothing', 'odd.swift: ']) {
    assert.ok(problems.some(problem => problem.startsWith(file)), file)
  }
  assert.deepEqual(problemsOf(new Map([['known.swift', 1]]), [['known.swift', 1, 'person']]), [])
})

test('the list says how each file is emptied', () => {
  for (const [file, uses, way] of STORES) assert.ok(uses > 0 && way in WAYS, file)
})
