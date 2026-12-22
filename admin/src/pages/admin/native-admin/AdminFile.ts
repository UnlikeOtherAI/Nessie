import { z } from 'zod'

export function readAdminFile(receipt: unknown,
  purpose: 'sms' | 'teamAvatar' | 'profileAvatar' | 'themeArchive' | 'workflowFile' | 'invoiceLogo',
  sample = false) {
  const limit = purpose === 'invoiceLogo' ? 2 * 1024 * 1024
    : purpose === 'themeArchive' ? 128 * 1024 : purpose === 'teamAvatar' ? 1_024 * 1_024 : 5_000_000
  const evidence = z.object({
    name: z.string().min(1).max(512),
    type: z.enum(['application/json', 'image/jpeg', 'image/png', 'application/pdf', 'image/webp', 'application/zip', 'application/x-zip-compressed']),
    size: z.coerce.number().int().min(1).max(limit), data: z.string().max(Math.ceil(limit / 3) * 4).optional(),
  })
  const parsed = evidence.safeParse(receipt)
  if (!parsed.success) return null
  const { name, size, type, data } = parsed.data
  if (purpose === 'invoiceLogo' && type !== 'image/jpeg' && type !== 'image/png') return null
  if ((type === 'application/json') !== (purpose === 'workflowFile')) return null
  const zip = type === 'application/zip' || type === 'application/x-zip-compressed'
  if (zip !== (purpose === 'themeArchive')) return null
  if (purpose === 'sms' ? type === 'image/webp' : type === 'application/pdf') return null
  try {
    const bytes = sample ? new Uint8Array(size) : Uint8Array.from(atob(data ?? ''), c => c.charCodeAt(0))
    if (bytes.length === size) return new File([bytes], name, { type })
  } catch { return null }
  return null
}
