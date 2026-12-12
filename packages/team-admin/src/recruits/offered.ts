import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieRecruitAccess, TeamInterface } from '@nessie/schemas'
import { agentPackageLead, type AgentPackage, type AgentPackageAgent } from '@nessie/schemas/agent-packages'

import { findBuiltInAgentPackage } from '../agent-templates/built-in.js'
import { listLiveAgentPackages, resolveLiveAgentPackage } from '../agent-templates/catalogue.js'
import { findNessieRecruit } from './registry.js'

/*
 * The agents a team can hire from the store, as they are offered now
 * (docs/standards/nessie-recruits.md → "The definition"): the published
 * template of each key, else the definition that ships with Nessie
 * (docs/standards/agent-templates.md). Every read of a recruit, from the
 * shelf to a hired agent's setup list, goes through here.
 */

export type OfferedRecruit = {
  /**
   * The access its job needs beyond the tools a hire keeps
   * (docs/standards/nessie-recruits.md → "Access"). It is the definition's
   * that ships with Nessie, read by key: a published version changes what an
   * agent says and brings, never what a hire is offered to grant.
   */
  access: readonly NessieRecruitAccess[]
  key: string
  lead: AgentPackageAgent
  /**
   * The store text to show as written. Null while the app's own translated
   * name and summary still describe it: the definition that ships, or a
   * published version that kept both texts.
   */
  listing: { name: string; summary: string } | null
  package: AgentPackage
}

const offered = (pkg: AgentPackage): OfferedRecruit => {
  const lead = agentPackageLead(pkg)
  const builtIn = findBuiltInAgentPackage(pkg.key)
  const describedByApp = builtIn !== null && builtIn.summary === pkg.summary
    && agentPackageLead(builtIn).name === lead.name
  const listing = describedByApp ? null : { name: lead.name, summary: pkg.summary }
  return { access: findNessieRecruit(pkg.key)?.access ?? [], key: pkg.key, lead, listing, package: pkg }
}

type Db = PrismaClient | Prisma.TransactionClient

/** The recruits a team of this interface is offered, in shelf order. */
export const listOfferedRecruits = async (db: Db, teamInterface: TeamInterface): Promise<OfferedRecruit[]> =>
  (await listLiveAgentPackages(db, { interface: teamInterface, placement: 'store' }))
    .map((live) => offered(live.package))

/** The recruit a key names, whatever interface it is offered in; null when no team is offered it. */
export const resolveOfferedRecruit = async (db: Db, key: string): Promise<OfferedRecruit | null> => {
  const live = await resolveLiveAgentPackage(db, key)
  return live?.package.placement === 'store' ? offered(live.package) : null
}
