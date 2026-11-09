import type { Surface, SurfaceIntent } from './page-types'
import { toKnowledge } from './surface-parents'

export const createKnowledgeSurfaces = (
  root: string, intent: SurfaceIntent, viewIntent: SurfaceIntent,
): Surface[] => [
  {
    depth: 0, pattern: /^\/knowledge-base\/pages\/[^/]+$/,
    root, section: 'knowledge', type: 'redirect',
  },

  // ── Knowledge ────────────────────────────────────────────────────────────
  {
    // No `contextualList`: the Knowledge section no longer has a secondary
    // sidebar, so on a phone the root screen is the outlet — the Finder's own
    // root column — exactly as `/dashboards` and `/search` already work.
    fillsViewport: true,
    depth: 0,
    intent,
    pattern: /^\/knowledge-base$/,
    root,
    section: 'knowledge',
    type: 'root',
  },
  {
    // Latest and Shared with me are listings the server computes, so they are
    // routes of their own rather than a selection inside the root: a surface
    // reached by leaving another screen has to be a route, or its state dies
    // with the popped layer.
    fillsViewport: true,
    depth: 1,
    identityOf: () => 'virtual:latest',
    intent,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/latest$/,
    root,
    section: 'knowledge',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    identityOf: () => 'virtual:shared',
    intent,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/shared-with-me$/,
    root,
    section: 'knowledge',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    identityOf: () => 'virtual:agents',
    intent,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/agents$/,
    root,
    section: 'knowledge',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `agent-documents:${match[1]}`,
    keyScope: () => 'agent-documents',
    intent,
    parentOf: () => ({
      label: 'Back to Agents',
      pathname: '/knowledge-base/agents',
    }),
    pattern: /^\/knowledge-base\/agents\/([^/]+)(?:\/items\/.+)?$/,
    root,
    section: 'knowledge',
    // On a phone an agent's home is pushed over the Agents directory. A wider
    // layout composes the agent beside the Documents tree or columns in the
    // same Finder, so opening it there selects in place rather than sliding a
    // second Finder over the first.
    splitInline: true,
    type: 'nested',
  },
  {
    // A Knowledge space keeps one screen identity across spaces: the mounted
    // team swaps its selection rather than remounting the route page.
    fillsViewport: true,
    depth: 1,
    identityOf: () => 'space',
    keyScope: () => 'space',
    intent,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/spaces\/([^/]+)(?:\/items\/.+)?$/,
    root,
    section: 'knowledge',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    identityOf: (match) => `view:${match[1]}`,
    keyScope: (identity) => identity,
    intent: viewIntent,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/views\/([^/]+)$/,
    root,
    section: 'knowledge',
    type: 'detail',
  },

]
