import type { Prisma } from '@prisma/client'
import {
  NEWSLETTER_SIGNUP_EMAIL_TAG,
  NEWSLETTER_SIGNUP_LIMITS,
  type AuthorizedActionContext,
  type CommsCustomerImportMapping,
  type CommsCustomerImportProperty,
  type CommsCustomerKey,
  type NewsletterSignupBlock,
  type NewsletterSignupField,
  type NewsletterSignupSettleResult,
} from '@nessie/schemas'
import {
  countConfirmedNewsletterSignups,
  holdConfirmedNewsletterSignup,
  loadNewsletterSignupForm,
  markNewsletterSignupAdded,
  markNewsletterSignupBlocked,
  type NewsletterScope,
  type NewsletterSettleSignup,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { addContactListMembers } from '../contact-lists/members.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { convertImportRow } from '../customer-import/conversion.js'
import type { CustomerImportProvider } from '../customer-import/provider.js'
import { CustomerImportWriteError } from '../customer-import/write-errors.js'
import { CustomerProviderError, type CustomerProvider } from '../customer-provider.js'
import { signupCrmFor } from './signup-service.js'

/**
 * Writing confirmed signups into the CRM (docs/standards/newsletter.md →
 * "Signup forms" → "The settle"). DeepCRM takes a write only under a
 * signed-in person's delegation, so this is a request's work: one batch, as
 * the person asking, each signup in its own transaction that holds its row
 * while the CRM is asked, so two people settling at once never write one
 * person twice. A CRM that cannot be reached stops the batch and leaves
 * everybody after it confirmed.
 */

/** Long enough for one record's lookup and write, which is all a transaction here waits on. */
const SETTLE_TRANSACTION_MS = 60_000

/**
 * The record's values from what the person typed, by the import's own
 * conversion: every field with a value is a column in the form's order, so a
 * given and a family name join into one name, a choice is its option's value
 * and the rest are trimmed and checked as an import cell is. A CRM that keeps
 * every person under a name gets the address as the name when the form asked
 * for none, so a form that asks only for an email still adds people. Null
 * when a value is not one the CRM takes.
 */
export const signupRecordValues = (
  fields: readonly NewsletterSignupField[],
  input: { email: string; values: Readonly<Record<string, string>> },
  properties: CommsCustomerImportProperty[],
): Record<string, unknown> | null => {
  const cells: string[] = []
  const mappings: CommsCustomerImportMapping[] = []
  for (const field of fields) {
    const value = field.tag === NEWSLETTER_SIGNUP_EMAIL_TAG ? input.email : input.values[field.tag]?.trim() ?? ''
    if (!value) continue
    mappings.push({ column: cells.length, destination: { key: field.propertyKey, kind: 'existing' } })
    cells.push(value)
  }
  const name = properties.find((property) =>
    property.isName && property.type === 'personal_name' && property.writable && property.required)
  if (name && !mappings.some((mapping) => mapping.destination.kind === 'existing' && mapping.destination.key === name.key)) {
    mappings.push({ column: cells.length, destination: { key: name.key, kind: 'existing' } })
    cells.push(input.email)
  }
  const converted = convertImportRow({ mappings, properties, row: { issues: [], ordinal: 1, values: cells } })
  return 'values' in converted ? converted.values : null
}

/** What a definite refusal makes of the signup; null for an answer that says nothing about the person. */
const blockFor = (error: CustomerImportWriteError): NewsletterSignupBlock | null => {
  if (!error.definite) return null
  if (error.code === 'CRM_DUPLICATE') return 'denied'
  return error.refusal === 'approval' ? 'approvalRequired' : error.refusal
}

type Settled =
  | { blockedCode: NewsletterSignupBlock; outcome: 'blocked' }
  | { existing: boolean; formId: string; listId: string; outcome: 'added'; signupId: string }

type SettleCrm = { authorityId: string; crm: CustomerImportProvider; properties: CommsCustomerImportProperty[]
  provider: CustomerProvider; userId: string }

const settleOne = async (
  tx: Prisma.TransactionClient,
  signup: NewsletterSettleSignup,
  crm: SettleCrm,
): Promise<Settled> => {
  const blocked = async (code: NewsletterSignupBlock): Promise<Settled> => {
    await markNewsletterSignupBlocked(tx, signup.id, code)
    return { blockedCode: code, outcome: 'blocked' }
  }
  const listId = signup.form.listId
  if (!listId) return blocked('noList')
  const fields = signup.form.fields as unknown as NewsletterSignupField[]
  const values = signup.values && typeof signup.values === 'object' && !Array.isArray(signup.values)
    ? signup.values as Record<string, string> : {}
  const converted = signupRecordValues(fields, { email: signup.email, values }, crm.properties)
  if (!converted) return blocked('invalid')
  // Somebody the CRM already has is used as they are: nothing of theirs is overwritten.
  const [existing] = await crm.provider.findByIdentity({ email: signup.email })
  let key: CommsCustomerKey | undefined = existing?.key
  if (!key) {
    try {
      key = await crm.crm.createRecord({ idempotencyKey: signup.id, values: converted })
    } catch (error) {
      if (!(error instanceof CustomerImportWriteError)) throw error
      const code = blockFor(error)
      // Not knowing whether the CRM took it is not a refusal: the row stays confirmed, and its
      // lookup finds the record next time if the write did land.
      if (!code) throw new CustomerProviderError('UNAVAILABLE', 'The CRM did not say whether it took the record.')
      return blocked(code)
    }
  }
  await addContactListMembers(tx, { authorityId: crm.authorityId, listId, recordIds: [key.recordId], userId: crm.userId })
  await markNewsletterSignupAdded(tx, signup.id, {
    authorityId: crm.authorityId, providerRecordId: key.recordId, userId: crm.userId,
  })
  return { existing: Boolean(existing), formId: signup.form.id, listId, outcome: 'added', signupId: signup.id }
}

/**
 * One batch of the team's confirmed signups, or one form's, oldest first.
 * The caller asks again while `remaining` is above zero.
 */
export const settleNewsletterSignups = async (
  contacts: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  formId: string | null,
): Promise<NewsletterSignupSettleResult> => {
  const { prisma } = contacts
  if (formId) await loadNewsletterSignupForm(prisma, scope, formId)
  const { authority, crm, provider } = await signupCrmFor(contacts, actor, scope)
  const settle: SettleCrm = {
    authorityId: authority.id, crm, properties: (await crm.properties()).properties, provider, userId: scope.userId,
  }
  let added = 0
  let blocked = 0
  for (let turn = 0; turn < NEWSLETTER_SIGNUP_LIMITS.settleBatch; turn += 1) {
    const settled = await prisma.$transaction(async (tx) => {
      const signup = await holdConfirmedNewsletterSignup(tx, scope, formId)
      return signup ? settleOne(tx, signup, settle) : null
    }, { timeout: SETTLE_TRANSACTION_MS })
    if (!settled) break
    if (settled.outcome === 'blocked') {
      blocked += 1
      continue
    }
    added += 1
    await emitAuditEvent(prisma, {
      action: 'comms.newsletter.signup_added',
      actorContext: actor,
      metadata: { existingRecord: settled.existing, formId: settled.formId, listId: settled.listId, teamId: scope.teamId },
      outcome: 'success',
      resourceId: settled.signupId,
      resourceType: 'newsletter_signup',
    })
  }
  return { added, blocked, remaining: await countConfirmedNewsletterSignups(prisma, scope, formId) }
}
