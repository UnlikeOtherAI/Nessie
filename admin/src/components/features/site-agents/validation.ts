import { z } from 'zod'
import type { SiteAgentInput } from '../../../facades/site-agents/hooks'

export type SiteAgentFieldErrors = Partial<Record<'name' | 'frontendOrigin', string>>
export const validateSiteAgent = (input: SiteAgentInput, required: string, invalid: string): SiteAgentFieldErrors => {
  const errors: SiteAgentFieldErrors = {}
  if (!input.name.trim()) errors.name = required
  if (!input.frontendOrigin.trim()) errors.frontendOrigin = required
  else {
    try {
      const origin = new URL(input.frontendOrigin)
      if (origin.protocol !== 'http:' && origin.protocol !== 'https:') errors.frontendOrigin = invalid
    } catch { errors.frontendOrigin = invalid }
  }
  return errors
}

export type HostIdentityValidation =
  | { ok: true; externalTenantRef: string; publicKey: Record<string, string> }
  | { ok: false; tenantErrorKey?: 'requiredField'; keyErrorKey?: 'requiredField' | 'hostKeyInvalid' }

/** Validate both required fields together so submitting an empty form flags every missing field inline. */
export const validateHostIdentityInput = (tenant: string, key: string): HostIdentityValidation => {
  const externalTenantRef = tenant.trim()
  const trimmedKey = key.trim()
  const tenantErrorKey = externalTenantRef.length === 0 ? 'requiredField' : undefined
  let keyErrorKey: 'requiredField' | 'hostKeyInvalid' | undefined
  let publicKey: Record<string, string> | undefined

  if (trimmedKey.length === 0) {
    keyErrorKey = 'requiredField'
  } else {
    try {
      publicKey = z.record(z.string(), z.string()).parse(JSON.parse(trimmedKey))
    } catch {
      keyErrorKey = 'hostKeyInvalid'
    }
  }

  if (tenantErrorKey || keyErrorKey || !publicKey) {
    return { ok: false, ...(tenantErrorKey ? { tenantErrorKey } : {}), ...(keyErrorKey ? { keyErrorKey } : {}) }
  }
  return { ok: true, externalTenantRef, publicKey }
}
