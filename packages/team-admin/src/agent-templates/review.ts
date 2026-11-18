import { catalogContentDigest } from '@nessie/runtime'
import { AgentPackageSchema, type AgentPackage, type CatalogContentSnapshot } from '@nessie/schemas'

import { agentInstructionsPath, agentPersonalityPath } from './package-files.js'

/*
 * What the safety check reads (docs/standards/agent-templates.md → "The
 * safety check"): every text of the package, in the one evidence shape the
 * checker of skills and apps already takes. The two instruction texts of each
 * agent are documents; every other string, down to a link's purpose and an
 * agent's job, is metadata the checker reads as evidence too. The digest of
 * this snapshot is what a clean check is bound to, so any edit needs a new one.
 */
export const agentPackageSnapshot = (input: AgentPackage): CatalogContentSnapshot => {
  const pkg = AgentPackageSchema.parse(input)
  return {
    // A package names skills by slug and carries none: nothing it depends on is missing from the evidence.
    dependenciesComplete: true,
    documents: pkg.agents.flatMap((agent) => [
      { body: agent.instructions, path: agentInstructionsPath(agent.id) },
      ...(agent.personality ? [{ body: agent.personality, path: agentPersonalityPath(agent.id) }] : []),
    ]),
    format: 1,
    metadata: {
      ...pkg,
      agents: pkg.agents.map((agent) => {
        const rest: Record<string, unknown> = { ...agent }
        delete rest.instructions
        delete rest.personality
        return rest
      }),
    },
    subjectKind: 'agent_package',
  }
}

/** The identity of a package's content: two packages with one digest are the same to every reader. */
export const agentPackageDigest = (pkg: AgentPackage): string => catalogContentDigest(agentPackageSnapshot(pkg))
