import type { KelpieJob } from '@nessie/schemas'
import { sanitizeKelpieOutput } from '@nessie/runtime/kelpie'

/** Encoded pixels are transport data, never prose for the language model. */
export const kelpieResultForModel = (
  job: KelpieJob,
  trustedImageAttachmentIds: ReadonlySet<string> = new Set(),
): KelpieJob => {
  if (!job.output) return job
  if (job.operation === 'snapshot') {
    const { screenshot, image, ...output } = job.output
    if (screenshot === undefined && image === undefined) return job
    return { ...job, output: { ...output,
      screenshot: 'Captured on the device. This result supplies page structure; screenshot pixels are not in model context.',
    } }
  }
  if (job.operation !== 'control') return job
  return { ...job, output: sanitizeKelpieOutput(job.output, job.operation, trustedImageAttachmentIds) }
}
