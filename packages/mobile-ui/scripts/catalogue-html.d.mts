import type { ScannedCatalogue } from './catalogue-scan.mjs'

export type CatalogueDocument = ScannedCatalogue & {
  screenshots?: Record<string, Record<string, Record<string, Record<string, string>>>>
}

export declare function renderCatalogueHtml(data: CatalogueDocument): string
