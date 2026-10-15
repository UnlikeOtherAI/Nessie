import { createHash } from 'node:crypto'

/** Canonical decoded source identity, shared by indexing and retained inference receipts. */
export const agentMailSourceHash = (subject: string, text: string): string =>
  createHash('sha256').update(JSON.stringify([subject, text])).digest('hex')
