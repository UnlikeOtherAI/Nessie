import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { CommsEndpointAuthorityBindingSchema, type CommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'

const SourceSchema = z.object({ endpointAuthority: CommsEndpointAuthorityBindingSchema.optional(),
  originalAnswerer: AuthorizedActionContextSchema.optional() }).strict()

/** The endpoint source is fixed at question creation; Share adds only its own original authorizer. */
export const readCommsQuestionAuthoritySource = (value: unknown): {
  endpointAuthority: CommsEndpointAuthorityBinding | null; originalAnswerer: AuthorizedActionContext | null;
} => {
  const parsed = SourceSchema.safeParse(value)
  return parsed.success ? { endpointAuthority: parsed.data.endpointAuthority ?? null,
    originalAnswerer: parsed.data.originalAnswerer ?? null } : { endpointAuthority: null, originalAnswerer: null }
}

export const commsQuestionAuthoritySource = (
  endpointAuthority: CommsEndpointAuthorityBinding | null, originalAnswerer?: unknown,
): Prisma.InputJsonObject => {
  const value = SourceSchema.parse({ ...(endpointAuthority ? { endpointAuthority } : {}),
    ...(originalAnswerer ? { originalAnswerer } : {}) })
  // The owning runtime schema validates every field before this JSON-only persistence boundary.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject
}
