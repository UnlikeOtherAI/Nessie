import { z } from 'zod'
import { IntegratedProductResponseSchema } from './integrations.js'
import { ProductSurfaceSchema } from './integration-plugin.js'

/** Shell discovery needs activation decisions and declarations, never account metadata or full manifests. */
export const ProductSurfaceDirectoryEntrySchema = IntegratedProductResponseSchema.pick({
  slug: true, name: true, summary: true, capabilities: true,
}).extend({
  accountLink: IntegratedProductResponseSchema.shape.accountLink.unwrap().pick({ status: true }).nullable(),
  teamEnablement: IntegratedProductResponseSchema.shape.teamEnablement.unwrap().pick({ enabled: true }).nullable(),
  mcpInstallation: IntegratedProductResponseSchema.shape.mcpInstallation.unwrap()
    .pick({ lifecycleState: true }).nullable(),
  surfaces: ProductSurfaceSchema.array(),
})
export type ProductSurfaceDirectoryEntry = z.infer<typeof ProductSurfaceDirectoryEntrySchema>
