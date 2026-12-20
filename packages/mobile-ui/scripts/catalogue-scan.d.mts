export type ComplexFlowDoc = {
  category: string
  headline: string
  usage: string
  interactions: string[]
  responsive: string
}

export type ScannedPage = {
  id: string
  title: string
  summary: string
  kind: 'components' | 'example'
  viewName: string
  docs: ComplexFlowDoc | null
  components: string[]
}

export type ScannedComponent = {
  id: string
  swift: string
  compose: string
  reactNative: string
  family: string
  status: string
  use: string
  note: string | null
  page: string | Record<string, string> | null
  galleryPages: string[]
  examples: string[]
  sources: { swift: string[]; compose: string[]; reactNative: string[] }
  usedIn: { swift: string[]; compose: string[]; reactNative: string[] }
  usageCount: number
  sourceHash: string
  visualHash: string
  recentCommits: Array<{ hash: string; date: string; author: string; subject: string; platforms: string[] }>
}

export type ScannedCatalogue = {
  schema: number
  tokensHash: string
  rendererVisualHashes: { ios: string; compose: string; rn: string }
  iconCount: number
  tokenCount: number
  families: Array<{ id: string; label: string; summary: string }>
  pages: ScannedPage[]
  components: ScannedComponent[]
}

export declare const FAMILIES: Array<{ id: string; label: string; summary: string }>
export declare const COMPLEX_FLOW_DOCS: Record<string, ComplexFlowDoc>
export declare function sha256Short(parts: string[]): string
export declare function scanCatalogue(
  repoRoot: string,
  pkgRoot: string,
  options?: { includeGitHistory?: boolean; includeProductionUsages?: boolean },
): ScannedCatalogue
