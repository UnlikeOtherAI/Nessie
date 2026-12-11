import { ManualStartAuthorityError, recordManualStartDelivery as persistDelivery } from '@nessie/db'
import { AgentAccessUnavailableError, consumeActorHumanAuthority } from '@nessie/runtime'

export { EXPLICIT_START_DELIVERY } from '@nessie/db'

export const recordManualStartDelivery: typeof persistDelivery = async (tx, actor, target, input) => {
  if (actor.actionContext.uoaIdentity) {
    const live = await consumeActorHumanAuthority(tx, actor)
    if (live.status === 'expired' || live.status === 'unavailable') throw new AgentAccessUnavailableError()
    if (live.status !== 'allowed' || live.entitlements.kind !== 'uoa'
      || live.entitlements.userId !== actor.actor.actorId
      || live.entitlements.organizationId !== actor.tenant.organizationId
      || !actor.tenant.teamId || !live.entitlements.teamIds.includes(actor.tenant.teamId)) {
      throw new ManualStartAuthorityError()
    }
  }
  return persistDelivery(tx, actor, target, input)
}
