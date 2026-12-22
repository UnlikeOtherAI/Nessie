import { z } from 'zod'

export function readAdminFile(receipt: unknown, purpose: 'sms' | 'teamAvatar' | 'profileAvatar', sample = false) {
  const limit = purpose === 'teamAvatar' ? 1_024 * 1_024 : 5_000_000
  const evidence = z.object({
    name: z.string().min(1).max(512),
    type: z.enum(['image/jpeg', 'image/png', 'application/pdf', 'image/webp']),
    size: z.coerce.number().int().min(1).max(limit), data: z.string().max(Math.ceil(limit / 3) * 4).optional(),
  })
  const parsed = evidence.safeParse(receipt)
  if (!parsed.success) return null
  const { name, size, type, data } = parsed.data
  if (purpose === 'sms' ? type === 'image/webp' : type === 'application/pdf') return null
  try {
    const bytes = sample ? new Uint8Array(size) : Uint8Array.from(atob(data ?? ''), c => c.charCodeAt(0))
    if (bytes.length === size) return new File([bytes], name, { type })
  } catch { return null }
  return null
}
