import assert from 'node:assert/strict'
import test from 'node:test'
import { reportReferences } from '../src/lib/research-report'

test('canonical references accept escaped prose and auto-linked URLs without changing their targets', () => {
  const sources = reportReferences(String.raw`\[12\] Title \[A\] — [https\:\/\/example\.com/a_(b)](https://example.com/a_(b)) · 2026-11-13
\[18\] Unlinked — https\:\/\/example\.org/a\?x=1&y=2
[20] Angle — <https://example.net/a_(b)>
\[21\] Link title — [Named source](<https://example.net/b_(c)> "Source")`)
  assert.deepEqual([...sources.keys()], [12, 18, 20, 21])
  assert.equal(sources.get(12)?.title, 'Title [A]')
  assert.equal(sources.get(12)?.url, 'https://example.com/a_(b)')
  assert.equal(sources.get(18)?.url, 'https://example.org/a?x=1&y=2')
  assert.equal(sources.get(21)?.url, 'https://example.net/b_(c)')
})

test('projected references do not admit code examples, credentials or unsafe destinations', () => {
  const sources = reportReferences(String.raw`~~~text
\[1\] Example — [fake](https://fake.example)
~~~
    \[2\] Indented — https://fake.example
\[3\] Credentials — [label](https://user:pass@example.org)
\[4\] Script — [label](javascript:alert(1))
\[5\] Relative — [label](/admin)
\[6\] Actual — [label](https://safe.example)`)
  assert.deepEqual([...sources.keys()], [6])
})
