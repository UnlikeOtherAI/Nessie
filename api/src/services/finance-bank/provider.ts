import type { PinnedFetch, ResolveHost } from '@nessie/runtime/url-safety'
import type { z } from 'zod'
import type { FinanceBankDirectorySchema, FinanceBankDirectoryQuery, FinanceBankProviderId, FinanceBankSnapshot } from '@nessie/schemas/finance-bank-connections'

export type BankHttp = { fetchImpl?: PinnedFetch; resolveHost?: ResolveHost }
export type BankEnvironment = 'sandbox' | 'production'
export type BankStart = { teamId: string; actorId: string; returnUrl: string
  bankId?: string; email?: () => Promise<string> }
export type CompletedBankLink = { public_token: string; institution: { name: string } }
export interface FinanceBankProvider {
  id: FinanceBankProviderId
  environment: BankEnvironment
  directory?(query: FinanceBankDirectoryQuery): Promise<Omit<z.infer<typeof FinanceBankDirectorySchema>, 'teamId' | 'organizationId'>>
  start(input: BankStart): Promise<{ link_token: string; hosted_link_url: string
    expiration: string; institution?: string }>
  result(link: string): Promise<{ item?: CompletedBankLink; exited: boolean }>
  exchange(proof: string): Promise<{ access_token: string }>
  snapshot(token: string, now?: Date): Promise<FinanceBankSnapshot>
  disconnect(token: string): Promise<void>
}

export class BankProviderError extends Error {
  constructor(readonly reason: 'retry' | 'reconnect' | 'not_ready' | 'removed') { super('Bank provider unavailable') }
}

// Money stays decimal text throughout, including values outside IEEE-754 precision.
export function parseBankResponse(body: string): unknown {
  return JSON.parse(body, (key: string, value: unknown, source?: { source?: string }) => {
    if (typeof value === 'number' && ['amount', 'current', 'balance'].includes(key)) return source?.source
    return value
  })
}

export function bankPeriod(now: Date) {
  const first = new Date(now)
  first.setUTCDate(first.getUTCDate() - 29)
  return { start: first.toISOString().slice(0, 10), end: now.toISOString().slice(0, 10) }
}
