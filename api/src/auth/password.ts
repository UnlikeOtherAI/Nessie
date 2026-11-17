import { scrypt as nodeScrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(nodeScrypt)
const HASH_PREFIX = 'scrypt'
const KEY_LENGTH = 64
const ENCODED_HASH_PATTERN = new RegExp(`^[0-9a-f]{${KEY_LENGTH * 2}}$`, 'i')

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16).toString('hex')
  const derivedKey = (await scrypt(password, salt, KEY_LENGTH)) as Buffer
  return `${HASH_PREFIX}$${salt}$${derivedKey.toString('hex')}`
}

export const verifyPassword = async (
  password: string,
  passwordHash: string,
): Promise<boolean> => {
  const [prefix, salt, encodedHash, ...rest] = passwordHash.split('$')

  // Buffer.from(…, 'hex') silently drops invalid input, so a malformed hash
  // would decode to zero bytes and compare equal to a zero-length scrypt output.
  if (
    prefix !== HASH_PREFIX ||
    !salt ||
    rest.length > 0 ||
    encodedHash === undefined ||
    !ENCODED_HASH_PATTERN.test(encodedHash)
  ) {
    return false
  }

  const expectedHash = Buffer.from(encodedHash, 'hex')
  const actualHash = (await scrypt(password, salt, KEY_LENGTH)) as Buffer
  return timingSafeEqual(expectedHash, actualHash)
}
