import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const bridge = fileURLToPath(new URL('./strata-token-offsets.py', import.meta.url))

/** Use the preflight pin throughout the run. Only the already verified synthetic payload goes to stdin. */
export function createStrataTokenOffsets({ python, source, pack, tokenizer }) {
  if (![python, source, pack, tokenizer].every(value => typeof value === 'string' && value.length > 0)) {
    throw new Error('Expected local tokenizer executable, source, pack and frozen fingerprint')
  }
  return (text) => {
    const result = spawnSync(python, ['-B', bridge, 'offsets', source, pack, tokenizer], {
      input: text, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: 15_000, windowsHide: true,
    })
    if (result.status !== 0) throw new Error('Local tokenizer failed')
    const offsets = JSON.parse(result.stdout)
    if (offsets?.tokenizer !== tokenizer || !Array.isArray(offsets.lengths)) throw new Error('Local tokenizer mismatch')
    return offsets.lengths
  }
}
