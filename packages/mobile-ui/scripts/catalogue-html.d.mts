import type { ScannedCatalogue } from './catalogue-scan.mjs'

export type ScreenshotRecord = {
  path: string
  sha256: string
  bytes: number
  capturedVisualHash: string
  capturedAt: string
  viewport: string
}

export type CatalogueDocument = ScannedCatalogue & {
  removedComponents?: Array<{
    id: string
    removedAt: string
    lastSourceHash: string
    lastVisualHash: string
  }>
  screenshots?: Record<string, Record<string, Record<string, Record<string, ScreenshotRecord | string>>>>
}

export declare function renderCatalogueHtml(data: CatalogueDocument): string
