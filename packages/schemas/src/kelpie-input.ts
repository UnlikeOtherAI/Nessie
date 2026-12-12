import { z } from 'zod'

const EmptyInput = z.object({}).strict()
const UrlInput = z.object({ url: z.string().min(1).max(8000).refine(value => {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && !/[\u0000-\u001f\u007f]/u.test(value)
  } catch { return false }
}, 'A public HTTP or HTTPS URL without credentials is required.') }).strict()
const Selector = z.string().min(1).max(2000)
const Delta = z.number().finite().min(-10000).max(10000)

/** One wire contract shared with native adapters. Arbitrary evaluation, cookie
 * access and account operations are deliberately absent from these inputs. */
export const KelpieOperationInputSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('present'), input: EmptyInput }),
  z.object({ operation: z.literal('tabs'), input: EmptyInput }),
  z.object({ operation: z.literal('open'), input: UrlInput }),
  z.object({ operation: z.literal('navigate'), input: UrlInput }),
  z.object({ operation: z.literal('snapshot'), input: z.object({ includeScreenshot: z.boolean().optional() }).strict() }),
  z.object({ operation: z.literal('click'), input: z.object({ selector: Selector }).strict() }),
  z.object({ operation: z.literal('type'), input: z.object({ selector: Selector, text: z.string().max(12000) }).strict() }),
  z.object({ operation: z.literal('scroll'), input: z.object({ deltaY: Delta, deltaX: Delta.optional() }).strict() }),
  z.object({ operation: z.literal('back'), input: EmptyInput }),
  z.object({ operation: z.literal('forward'), input: EmptyInput }),
  z.object({ operation: z.literal('reload'), input: EmptyInput }),
  z.object({ operation: z.literal('extract'), input: z.object({ question: z.string().min(1).max(2000),
    maxOutputCharacters: z.number().int().min(64).max(6000).optional() }).strict() }),
])
