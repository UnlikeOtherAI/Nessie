import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

/** Report domain codes only; responses can contain private request material. */
export class InstalledOwnerRequestError extends Error {
  readonly statusCode: number
  readonly domainCode: string | null
  constructor(statusCode: number, body: unknown) {
    super('Installed owner request refused')
    this.name = 'InstalledOwnerRequestError'
    this.statusCode = statusCode
    const parsed = z.object({ error: z.object({ code: z.string().regex(/^[A-Z_]{1,80}$/u) }) }).safeParse(body)
    this.domainCode = parsed.success ? parsed.data.error.code : null
  }
}

/** The journey can outlive an access token; rotate through the real cookie endpoint. */
export const createInstalledOwnerAccess = (app: FastifyInstance, token: string, refreshToken: string) => {
  const expiration = () => z.object({ exp: z.number() }).parse(
    JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'))).exp * 1000
  const accessToken = async () => {
    if (expiration() > Date.now() + 60_000) return token
    const response = await app.inject({ method: 'POST', url: '/api/auth/refresh',
      headers: { cookie: `nessie_refresh=${refreshToken}` }, payload: {} })
    const body: unknown = response.json()
    if (response.statusCode >= 400) throw new InstalledOwnerRequestError(response.statusCode, body)
    const rotated = response.cookies.find(cookie => cookie.name === 'nessie_refresh')?.value
    if (!rotated) throw new Error('Installed owner refresh cookie missing')
    token = z.object({ data: z.object({ token: z.string().min(1) }) }).parse(body).data.token
    refreshToken = rotated
    return token
  }
  const request = async (input: { method: 'GET' | 'POST'; url: string; payload?: Record<string, unknown> }) => {
    const response = await app.inject({ ...input, headers: { authorization: `Bearer ${await accessToken()}` } })
    const body: unknown = response.json()
    if (response.statusCode >= 400) throw new InstalledOwnerRequestError(response.statusCode, body)
    return z.object({ data: z.unknown() }).parse(body).data
  }
  return { accessToken, request }
}
