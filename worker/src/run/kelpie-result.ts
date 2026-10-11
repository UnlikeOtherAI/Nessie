import type { KelpieJob } from '@nessie/schemas'

/** Encoded pixels are transport data, never prose for the language model. */
export const kelpieResultForModel = (job: KelpieJob): KelpieJob => {
  if (job.operation !== 'snapshot' || !job.output) return job
  const { screenshot, image, ...output } = job.output
  if (screenshot === undefined && image === undefined) return job
  return { ...job, output: { ...output,
    screenshot: 'Captured on the device. This result supplies page structure; screenshot pixels are not in model context.',
  } }
}
