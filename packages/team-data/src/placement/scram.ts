import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'

// A team role's password is sent to Postgres as a SCRAM-SHA-256 verifier, not
// in the clear, so a server that logs DDL never records the password itself.
// The verifier format is Postgres's own (`SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`).

const ITERATIONS = 4096
const VERIFIER = /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/

/** A fresh random password: 64 hex digits, which needs no SASLprep and no quoting. */
export const newTeamRolePassword = (): string => randomBytes(32).toString('hex')

export const scramVerifier = (password: string): string => {
  if (!/^[0-9a-f]{64}$/.test(password)) throw new Error('[team-data] a team role password is 64 hex digits')
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256')
  const clientKey = createHmac('sha256', salted).update('Client Key').digest()
  const storedKey = createHash('sha256').update(clientKey).digest()
  const serverKey = createHmac('sha256', salted).update('Server Key').digest()
  const verifier = `SCRAM-SHA-256$${ITERATIONS}:${salt.toString('base64')}$${storedKey.toString('base64')}`
    + `:${serverKey.toString('base64')}`
  if (!VERIFIER.test(verifier)) throw new Error('[team-data] produced a malformed SCRAM verifier')
  return verifier
}
