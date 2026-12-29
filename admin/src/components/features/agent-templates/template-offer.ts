import { AGENT_PACKAGE_SETUP_STEPS, type AgentPackage } from '@nessie/schemas/agent-packages'

type ListingFields = {
  teamInterface: AgentPackage['interface']; age: number | null; offeredTo: AgentPackage['offeredTo']
  summary: string; purpose: string; setupSteps: readonly string[]
}

export function listingMatches(draft: AgentPackage, fields: ListingFields): boolean {
  if (draft.summary !== fields.summary.trim()) return false
  if (draft.placement !== 'store') return draft.purpose === fields.purpose.trim()
  const savedSteps = draft.setupSteps ?? []
  return draft.interface === fields.teamInterface
    && draft.minimumAge === fields.age
    && draft.offeredTo === fields.offeredTo
    && AGENT_PACKAGE_SETUP_STEPS.every((step) => savedSteps.includes(step) === fields.setupSteps.includes(step))
}

export function templateListing(draft: AgentPackage, fields: ListingFields): AgentPackage {
  const { teamInterface, age, offeredTo, summary, purpose, setupSteps } = fields
  const store = draft.placement === 'store'
  const next: AgentPackage = {
    ...draft, interface: teamInterface, minimumAge: age, offeredTo, summary: summary.trim(),
  }
  delete next.purpose
  delete next.setupSteps
  if (store) {
    const chosen = AGENT_PACKAGE_SETUP_STEPS.filter((step) => setupSteps.includes(step))
    if (chosen.length > 0) next.setupSteps = chosen
  } else {
    next.purpose = purpose.trim()
  }
  return next
}

export function templateNotes(draft: AgentPackage, install: string, afterImport: string): AgentPackage {
  const next: AgentPackage = { ...draft }
  // An emptied note is an absent one: a package with neither opens no first conversation.
  if (install.trim()) next.install = install.trim()
  else delete next.install
  if (afterImport.trim()) next.afterImport = afterImport.trim()
  else delete next.afterImport
  return next
}
