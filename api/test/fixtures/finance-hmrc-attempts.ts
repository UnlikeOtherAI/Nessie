import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { SandboxError, type SandboxOptions } from '../../src/services/finance-hmrc-vat/sandbox.js'
import { vatFigures } from '../../src/services/finance-hmrc-vat/vat-return.js'
import { exampleBoxes } from './finance-hmrc-examples.js'

const privateFile = { flag: 'wx', mode: 0o600, flush: true } as const
const attempt = z.object({
  key: z.string().regex(/^[A-Z0-9#]{4}$/), example: z.enum(['payment', 'repayment', 'nil']),
  figures: z.record(z.number().finite()),
})

/** One workstation can claim a test VRN/period only once, including across crashes.
 * Reconciliation is read-only. Use a fresh test organisation to repeat the exercise. */
export function sandboxAttempts(vrn: string, dir = join(homedir(), '.nessie', 'hmrc-sandbox', 'attempts')) {
  const idFor = (key: string) => createHash('sha256').update(vrn + '/' + key).digest('hex')
  function claimFor(example: string, version: string, report: (id: string) => void): NonNullable<SandboxOptions['claim']> {
    return async (key, figures) => {
      const id = idFor(key)
      const record = { at: new Date().toISOString(), version, ...attempt.parse({ key, example, figures }) }
      await mkdir(dir, { recursive: true, mode: 0o700 })
      try {
        await writeFile(join(dir, id + '.json'), JSON.stringify(record), privateFile)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new SandboxError('Attempt already recorded. No POST. Use --reconcile ' + id)
        }
        throw new SandboxError('Could not save the attempt. No POST.')
      }
      report(id)
      return async result => {
        const response = { at: new Date().toISOString(), ...result }
        await writeFile(join(dir, id + '.result.json'), JSON.stringify(response), privateFile)
      }
    }
  }
  async function load(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new SandboxError('Expected the local attempt ID.')
    const entry = attempt.parse(JSON.parse(await readFile(join(dir, id + '.json'), 'utf8')))
    const fields = Object.keys(vatFigures(exampleBoxes(entry.example)))
    const figures = entry.figures
    if (idFor(entry.key) !== id || fields.length !== Object.keys(figures).length
      || !fields.every(field => Object.hasOwn(figures, field))) {
      throw new SandboxError('Local attempt does not match this test organisation or return format.')
    }
    return { key: entry.key, figures: figures as ReturnType<typeof vatFigures> }
  }
  return { claimFor, load }
}
