/** A structural provider contract error, never a byte or execution budget. */
export class GmailReadLimitError extends Error {
  constructor(_kind: 'structure') {
    super('[comms-google] Gmail returned invalid reply metadata')
    this.name = 'GmailReadLimitError'
  }
}

/** Retrieve complete email bodies before projecting them into a model's context. */
export const decodeGmailBody = (value: unknown): string =>
  typeof value === 'string' ? Buffer.from(value, 'base64url').toString('utf8') : ''
