import type { AuthorizedActionContext, CommsContactAssignmentKey } from '@nessie/schemas'
import { resolveCrmRecordProvider } from '../crm-records/resolution.js'
import { customerViewer } from '../customer-provider-resolution.js'
import type { ContactServiceDeps } from './deps.js'

export const contactRecordProvider = (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  authority: Parameters<typeof resolveCrmRecordProvider>[0]['authority'],
  kind: CommsContactAssignmentKey['kind'],
  objectId?: string,
) => (deps.resolveRecordProvider ?? resolveCrmRecordProvider)({
  kind: kind === 'person' ? 'contacts' : kind === 'business' ? 'businesses' : 'objects',
  ...(kind === 'location' ? { objectId } : {}), authority,
  viewer: customerViewer(actor, actor.actionContext.requestId),
  secretResolver: deps.secretResolver, deepCrm: deps.deepCrm,
})
