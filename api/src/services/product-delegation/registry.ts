import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/** The deployment variable holding the products that may call Nessie for a signed-in person. */
export const PRODUCT_DELEGATIONS_ENV = 'NESSIE_PRODUCT_DELEGATIONS'

const httpsUrl = z.string().url().refine((value) => new URL(value).protocol === 'https:', 'must be an https URL')

const RegistrationSchema = z.object({
  /** SHA-256 of each key Nessie issued to the product, in hex. Two while a key is being replaced. */
  keyHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/iu).transform((value) => value.toLowerCase())).min(1).max(4),
  contextJwksUrl: httpsUrl,
  contextIssuer: z.string().min(1),
  sourceDomain: z.string().min(1),
  product: z.string().min(1),
  // A runner takes the real tool's name as an argument, so listing one would allow every tool.
  tools: z.array(z.string().regex(/^nessie_[a-z0-9_]+$/u)
    .refine((name) => !name.startsWith('nessie_tool_run_'), 'must name the tool itself, not a runner')).min(1),
}).strict()

const RegistrySchema = z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u), RegistrationSchema)

export type ProductRegistration = z.infer<typeof RegistrationSchema> & { name: string }

/** Refuses a malformed register, so a deployment never starts with a door it did not describe. */
export const parseProductRegistry = (value: string): ProductRegistration[] => {
  let input: unknown
  try {
    input = JSON.parse(value)
  } catch {
    throw new Error(`${PRODUCT_DELEGATIONS_ENV} is not valid JSON.`)
  }
  const parsed = RegistrySchema.safeParse(input)
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    throw new Error(`${PRODUCT_DELEGATIONS_ENV} is invalid at ${issue?.path.join('.') || 'its root'}: ${issue?.message}`)
  }
  const products = Object.entries(parsed.data).map(([name, registration]) => ({ name, ...registration }))
  const owners = new Map<string, string>()
  for (const { keyHashes, name } of products) {
    for (const hash of keyHashes) {
      const owner = owners.get(hash)
      if (owner) throw new Error(`${PRODUCT_DELEGATIONS_ENV} gives ${owner} and ${name} the same key.`)
      owners.set(hash, name)
    }
  }
  return products
}

/** The product a bearer belongs to, or null for every other credential. */
export const productForBearer = (
  products: readonly ProductRegistration[], bearer: string,
): ProductRegistration | null => {
  const presented = createHash('sha256').update(bearer, 'utf8').digest()
  let found: ProductRegistration | null = null
  for (const product of products) {
    for (const hash of product.keyHashes) {
      if (timingSafeEqual(Buffer.from(hash, 'hex'), presented)) found = product
    }
  }
  return found
}
