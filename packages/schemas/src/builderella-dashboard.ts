import { z } from 'zod'
import { BuilderellaHostSchema, BuilderellaRequestSchema } from '@nessie/executor-protocol'

export const BuilderellaComputerSchema = BuilderellaHostSchema.extend({
  executorId: z.string().uuid(), label: z.string(),
})
export const BuilderellaComputersSchema = z.array(BuilderellaComputerSchema)
export type BuilderellaComputer = z.infer<typeof BuilderellaComputerSchema>
export const BuilderellaDispatchSchema = BuilderellaRequestSchema.extend({ executorId: z.string().uuid() })
export type BuilderellaDispatch = z.infer<typeof BuilderellaDispatchSchema>
