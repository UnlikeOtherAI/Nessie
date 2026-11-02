import type { AuthorizedActionContext } from '@nessie/schemas'
import { MailboxConnectionError } from './mailbox-connections.js'

type Person = { id:string;displayName:string|null;email:string|null }
const binding = (actor:AuthorizedActionContext) => JSON.stringify([
  actor.actor.actorType,actor.actor.actorId,actor.tenant.organizationId,actor.tenant.teamId,
  actor.actionContext.teamId,actor.actionContext.effectiveUserId,actor.actionContext.uoaIdentity,
])
const unavailable = () => new MailboxConnectionError('not_permitted','Refresh the current team directory and try again.')

class MailboxRecipientSnapshot {
  readonly #binding:string
  readonly #expiresAt:number
  readonly #ids:ReadonlySet<string>
  constructor(actor:AuthorizedActionContext,people:readonly Person[],startedAt:number) {
    this.#binding=binding(actor)
    this.#expiresAt=startedAt+30_000
    this.#ids=new Set(people.filter(person=>Boolean(person.displayName || person.email)).map(person=>person.id))
  }
  permits(actor:AuthorizedActionContext,userId:string):boolean {
    if (binding(actor)!==this.#binding || this.#expiresAt<=Date.now()) throw unavailable()
    return this.#ids.has(userId)
  }
}
export type PreparedPrivateMailboxRecipients = MailboxRecipientSnapshot

/** Capture a fresh exact-team target read before locks; this is not caller authority. */
export const preparePrivateMailboxRecipients = async (actor:AuthorizedActionContext,
  loadCurrent:()=>Promise<readonly Person[]>):Promise<PreparedPrivateMailboxRecipients> => {
  const startedAt=Date.now()
  return new MailboxRecipientSnapshot(actor,await loadCurrent(),startedAt)
}
export const isPreparedPrivateMailboxRecipient = (prepared:PreparedPrivateMailboxRecipients|undefined,
  actor:AuthorizedActionContext,userId:string):boolean => {
  if (!(prepared instanceof MailboxRecipientSnapshot)) throw unavailable()
  return prepared.permits(actor,userId)
}
