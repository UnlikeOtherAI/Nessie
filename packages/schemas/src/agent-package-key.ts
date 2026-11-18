import { z } from 'zod'

/** Lower-case words joined by hyphens: a package key, an agent's id inside its package, a skill's slug. */
export const AGENT_PACKAGE_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u

/**
 * The key a hire is marked with: a recruit key or a ready-made sub-agent's
 * key (docs/standards/agent-templates.md). In a module of its own because the
 * recruit and sub-agent wire shapes name it and the package shape names them.
 */
export const AgentPackageKeySchema = z.string().min(2).max(40)
  .regex(AGENT_PACKAGE_SLUG, 'Use lower-case letters, digits and hyphens')
