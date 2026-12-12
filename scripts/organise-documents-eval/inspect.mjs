// Prints what a run did: its calls in order, the refusals, and every document it wrote or changed.
// node inspect.mjs <case-dir> [characters of each body to print | brief]
import { readFileSync } from 'node:fs'
const [dir, mode] = process.argv.slice(2)
const s = JSON.parse(readFileSync(`${dir}/state.json`, 'utf8'))
const j = readFileSync(`${dir}/journal.jsonl`, 'utf8').trim().split('\n').map(JSON.parse)
console.log(`calls=${j.length} refused=${j.filter(x => !x.ok).length} chars_read=${j.reduce((a, x) => a + x.chars, 0)}`)
console.log('order:', j.map(x => x.tool.replace('kb_', '') + (x.ok ? '' : '!')).join(' '))
const run = s.run.no
const made = s.pages.filter(p => p.authorType === 'agent' && p.createdRun === run)
for (const p of made) {
  const sp = s.spaces.find(x => x.id === p.spaceId)
  console.log(`\n### ${p.kind} "${p.title}" in ${sp.name} (${sp.id}) parent=${p.parentPageId ?? 'root'} task=${p.taskId ?? '-'} publishRequested=${!!p.publishRequested}`)
  if (p.body && mode !== 'brief') console.log(p.body.slice(0, Number(mode ?? 1500)))
}
for (const p of s.pages.filter(p => p.editedRun === run && p.createdRun !== run)) console.log(`\n### EDITED "${p.title}"\n${p.body.slice(0, 900)}`)
if (s.memories.length) console.log('\nmemories:', JSON.stringify(s.memories))
if (process.argv[4] === 'truth') for (const p of s.pages.filter(p => /Applying for/.test(p.body ?? ''))) console.log(p.id, '|', p.title, '|', p.body.split('\n').slice(1, 4).join(' | '))
