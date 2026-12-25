// node blind.mjs <attempt> <task>... — copies each task's reviews or patches to blind/ under shuffled letters.
// The key goes to gold/key-<attempt>-<tasks>.json. Judges never open it.
import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { efforts, taskById, work } from './lib.mjs'

const [attempt, ...ids] = process.argv.slice(2)
const key = {}
for (const dir of ['blind', 'gold']) mkdirSync(join(work, dir), { recursive: true })
for (const id of ids) {
  const review = taskById(id).kind === 'review'
  const file = (effort) => join(work, 'runs', `${id}-${effort}-${attempt}`, review ? 'final.md' : 'change.patch')
  const finished = efforts.filter((effort) => existsSync(join(file(effort), '../result.json'))
    && JSON.parse(readFileSync(join(file(effort), '../result.json'), 'utf8')).exitCode === 0)
  for (const letter of 'ABCD'.slice(0, finished.length)) {
    const [effort] = finished.splice(randomInt(finished.length), 1)
    const name = `${id}-${attempt}${letter}`
    // Links in a review name the tree it ran in.
    const text = readFileSync(file(effort), 'utf8').replaceAll(new RegExp(`${work}/wt/t[0-9a-f]{10}/`, 'g'), '')
    writeFileSync(join(work, 'blind', `${name}.${review ? 'md' : 'patch'}`), text)
    key[name] = effort
  }
}
writeFileSync(join(work, 'gold', `key-${attempt}-${ids.join('-')}.json`), JSON.stringify(key, null, 2))
