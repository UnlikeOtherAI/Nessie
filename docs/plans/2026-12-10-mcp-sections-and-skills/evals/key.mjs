// The answer key of a bank: sealed, committed by hash, and read only by the scorer (README "The bank").
//
// The runner never unseals it. It records what the program answered; `score.mjs` unseals the key with
// the custodian's passphrase, checks both committed hashes, and only then grades.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { env, fail, outDir, readJson, sha256 } from './lib.mjs'

const derive = (passphrase, salt) => scryptSync(passphrase, salt, 32)

/** AES-256-GCM under a key derived from the passphrase with scrypt: salt, iv, tag, ciphertext. */
export const seal = (plaintext, passphrase) => {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(passphrase, salt), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

export const unseal = (sealed, passphrase) => {
  const bytes = Buffer.from(sealed, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', derive(passphrase, bytes.subarray(0, 16)), bytes.subarray(16, 28))
  cipher.setAuthTag(bytes.subarray(28, 44))
  return Buffer.concat([cipher.update(bytes.subarray(44)), cipher.final()]).toString('utf8')
}

export const passphrase = (script) => env('MCP_P6_KEY_PASSPHRASE')
  ?? fail(script, 'MCP_P6_KEY_PASSPHRASE is not set. The custodian holds it; nothing can be graded without it.', 4)

export const BANK_FILE = 'bank.json'
export const COMMITMENT_FILE = 'commitment.json'
export const keyFile = (bank) => (bank.development ? 'development.key.json' : 'key.sealed.json')

/** Where a frozen bank lives: the folder itself, or MCP_P6_BANK_DIR. */
export const bankDir = (script) => env('MCP_P6_BANK_DIR', join(outDir(script), 'bank'))

/**
 * A frozen bank and its key, checked against what the custodian committed.
 *   - the bank file's bytes hash to the committed hash;
 *   - the key (unsealed, when it is sealed) hashes to the committed hash;
 *   - both name the same fixture fingerprint.
 */
export const loadBank = (script, { unsealKey = true } = {}) => {
  const dir = bankDir(script)
  const bankBytes = readFileSync(join(dir, BANK_FILE))
  const bank = JSON.parse(bankBytes.toString('utf8'))
  const commitment = readJson(join(dir, COMMITMENT_FILE))
  const problems = []
  if (sha256(bankBytes) !== commitment.bank) problems.push('the bank file changed after it was frozen')
  if (bank.fingerprint !== commitment.fingerprint) problems.push('the bank names another fixture than the commitment')
  let key = null
  if (unsealKey) {
    const path = join(dir, keyFile(bank))
    const plaintext = bank.development
      ? readFileSync(path, 'utf8')
      : unseal(readJson(path).sealed, passphrase(script))
    if (sha256(plaintext) !== commitment.key) problems.push('the key does not hash to the committed value')
    key = JSON.parse(plaintext)
    if (key.fingerprint !== bank.fingerprint) problems.push('the key names another fixture than the bank')
  }
  if (problems.length) fail(script, `the frozen bank in ${dir} cannot be used: ${problems.join('; ')}`, 4)
  return { dir, bank, commitment, key, development: bank.development === true }
}
