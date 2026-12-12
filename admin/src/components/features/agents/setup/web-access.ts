import type { DesignerToolGroup, DesignerToolOption } from '../../../../facades/designer/tool-catalog'

/**
 * Simple setup's "Does it need the web?" as tool policy
 * (docs/plans/2026-10-05-agent-setup-modes.md, decision 8).
 *
 * The question is the `web` category's ordinary builtins — the ones that are
 * on unless the policy says `false`. A tool there that needs an explicit
 * grant is somebody's deliberate decision on the Access tab and is no part of
 * a yes-or-no question, so it is neither read nor written here.
 */

const WEB_CATEGORY_ID = 'web'

/** The tools the one switch stands for, from the catalogue the picker draws. */
export const webAccessTools = (groups: readonly DesignerToolGroup[]): DesignerToolOption[] =>
  (groups.find((group) => group.translationKey === WEB_CATEGORY_ID)?.tools ?? [])
    .filter((tool) => tool.kind === 'builtin' && !tool.allowMode && !tool.locked)

export type WebAccessState = boolean | 'mixed'

/** On when every tool is, off when none is, and mixed in between. */
export const webAccessState = (
  tools: readonly DesignerToolOption[],
  toolState: Readonly<Record<string, boolean>>,
): WebAccessState => {
  if (tools.length === 0) return false
  const on = tools.filter((tool) => toolState[tool.key] ?? tool.defaultEnabled).length
  if (on === 0) return false
  return on === tools.length ? true : 'mixed'
}

/** The tool state with every web tool moved to `enabled`, and nothing else touched. */
export const withWebAccess = (
  tools: readonly DesignerToolOption[],
  toolState: Readonly<Record<string, boolean>>,
  enabled: boolean,
): Record<string, boolean> => ({
  ...toolState,
  ...Object.fromEntries(tools.map((tool) => [tool.key, enabled])),
})
