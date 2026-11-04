import { useMemo } from 'react'
import type {
  ChatAssistantSurface,
  DocumentsSectionSurface,
  IntegratedProductResponse,
  ProductSurfaceRequirement,
} from '@nessie/schemas'
import { useIntegratedProducts } from './hooks'

// A surface resolved against a live product record, carrying the product's
// identity so the shell can render + navigate without re-joining data.
type ResolvedBase = { productSlug: string; productName: string }
export type ResolvedChatAssistantSurface = ResolvedBase &
  Omit<ChatAssistantSurface, 'type' | 'requires'>
export type ResolvedDocumentsSectionSurface = ResolvedBase &
  Omit<DocumentsSectionSurface, 'type' | 'requires'>

export type ProductSurfaceRegistry = {
  chatAssistants: ResolvedChatAssistantSurface[]
  documentsSections: ResolvedDocumentsSectionSurface[]
  isLoading: boolean
}

// Evaluate a surface's `requires` against the live product record. Every clause
// is ANDed; an omitted clause is not checked. This is the single gate that
// makes a surface appear only for an activated product.
const meetsRequirements = (
  product: IntegratedProductResponse,
  requires: ProductSurfaceRequirement,
): boolean => {
  if (requires.linked && product.accountLink?.status !== 'linked') return false
  if (requires.teamEnabled && !product.teamEnablement?.enabled) return false
  if (requires.capability && !product.capabilities.includes(requires.capability)) return false
  if (requires.connectorActive && product.mcpInstallation?.lifecycleState !== 'active') {
    return false
  }
  return true
}

export const collectProductSurfaces = (
  products: IntegratedProductResponse[],
): Omit<ProductSurfaceRegistry, 'isLoading'> => {
  const chatAssistants: ResolvedChatAssistantSurface[] = []
  const documentsSections: ResolvedDocumentsSectionSurface[] = []

  for (const product of products) {
    for (const surface of product.surfaces) {
      if (!meetsRequirements(product, surface.requires)) continue
      const base = { productSlug: product.slug, productName: product.name }
      if (surface.type === 'chat_assistant') {
        chatAssistants.push({
          ...base,
          channelKind: surface.channelKind,
          productSlug: surface.productSlug,
          label: surface.label,
          iconGlyph: surface.iconGlyph,
        })
      } else {
        documentsSections.push({
          ...base,
          id: surface.id,
          label: surface.label,
          view: surface.view,
          iconGlyph: surface.iconGlyph,
        })
      }
    }
  }

  return { chatAssistants, documentsSections }
}

// The single seam the shell reads to know which product surfaces are live.
// Each integrated product arrives with its manifest's declared surfaces, so
// one read gives both activation state and surfaces; each surface is gated by
// `requires` and grouped by where it mounts.
export const useProductSurfaces = (): ProductSurfaceRegistry => {
  const productsQuery = useIntegratedProducts()
  const products = productsQuery.data
  const isLoading = productsQuery.isLoading
  return useMemo(() => ({
    ...collectProductSurfaces(products ?? []),
    isLoading,
  }), [products, isLoading])
}
