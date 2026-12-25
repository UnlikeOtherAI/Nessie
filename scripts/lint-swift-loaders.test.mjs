import assert from 'node:assert/strict'
import { test } from 'node:test'
import { silentLoaders } from './lint-swift-loaders.mjs'

const view = (content, after = '.task { await load() }') => `struct Part: View {
  var body: some View {
    Group {
${content}
    }
    ${after}
  }
}
`

test('a group that draws nothing at first never loads', () => {
  assert.deepEqual(silentLoaders(view('      if let name { Text(name) }')), [3])
  assert.deepEqual(silentLoaders(view('      if ready {\n        Text("a")\n      } else if failed { Text("}") }')), [3])
  assert.deepEqual(silentLoaders(view(
    '      switch phase {\n      case .loading:\n        EmptyView()\n      case .loaded:\n        Text("a")\n      }')), [3])
})

test('a stand-in, an else, or a view that is always there is enough', () => {
  assert.deepEqual(silentLoaders(view('      if let name { Text(name) } else { LoadStandIn() }')), [])
  assert.deepEqual(silentLoaders(view('      if failed { Text("a") } else { ProgressView() }')), [])
  assert.deepEqual(silentLoaders(view('      if failed { Text("a") }\n      Text("b")')), [])
  assert.deepEqual(silentLoaders(view(
    '      let shown = rows\n        .filter(\\.shown)\n      if shown.isEmpty { LoadStandIn() }\n      if !shown.isEmpty { Text("a") }')), [])
})

test('a group that starts nothing is not a loader', () => {
  assert.deepEqual(silentLoaders(view('      if let name { Text(name) }', '.disabled(busy)')), [])
  assert.deepEqual(silentLoaders(view('      if let name { Text(name) }', '.sheet(isPresented: $on) { Text("a").task {} }')), [])
})

test('a reason above the group excuses it', () => {
  const source = view('      if let name { Text(name) }')
  assert.deepEqual(silentLoaders(source.replace('    Group {', '    // May draw nothing: a closed preview asks nothing.\n    Group {')), [])
  assert.deepEqual(silentLoaders(source.replace('    Group {', '    // May draw nothing:\n    Group {')), [4])
})
