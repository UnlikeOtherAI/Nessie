import type { KelpieJob } from '@nessie/schemas'

/** Encoded pixels are transport data, never prose for the language model. */
export const kelpieResultForModel = (job: KelpieJob): KelpieJob => {
  if (!job.output) return job
  if (job.operation === 'snapshot') {
    const { screenshot, image, ...output } = job.output
    if (screenshot === undefined && image === undefined) return job
    return { ...job, output: { ...output,
      screenshot: 'Captured on the device. This result supplies page structure; screenshot pixels are not in model context.',
    } }
  }
  if (job.operation !== 'control' || !containsImagePayload(job.output)) return job
  return { ...job, output: {
    ...job.output,
    response: { version: 1, ok: false, error: { code: 'UNSUPPORTED',
      message: 'Kelpie image pixels were withheld because this result cannot be attached as an accounted image.',
      mayHaveCompleted: false } },
    resultWithheld: true,
  } }
}

const containsImagePayload = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(containsImagePayload)
  if (!value || typeof value !== 'object') return false
  const object = value as Record<string, unknown>
  if ('image' in object || 'screenshot' in object) return true
  if (object.type === 'image' && ('data' in object || 'base64' in object || 'bytes' in object)) return true
  const mediaType = typeof object.mimeType === 'string' ? object.mimeType
    : typeof object.contentType === 'string' ? object.contentType : ''
  if (mediaType.toLowerCase().startsWith('image/')
    && ('data' in object || 'base64' in object || 'bytes' in object)) return true
  return Object.values(object).some(containsImagePayload)
}
