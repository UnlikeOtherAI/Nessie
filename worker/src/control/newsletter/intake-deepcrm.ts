import { createHash } from 'node:crypto'

import type { ConsentRefusal } from './consent-crm.js'
import type { DeepCrmConsentAuthority } from './consent-deepcrm.js'
import { callDeepCrmAsSubject, type DeepCrmSubjectCallFor } from './deepcrm-subject.js'

/**
 * What a person submitted through a form, written to DeepCRM as their own act
 * (docs/standards/contact-forms.md → "After a submit"): one
 * `crm_intake_submit`. It takes the email, the phone and the other mapped
 * values; makes the person, or pairs them with the one person who already has
 * that email or phone, replacing nothing stored; and keeps the form's name as
 * where they came from, which is what tells apart the people several forms put
 * on one list.
 */

export const DEEPCRM_INTAKE_TOOL = 'crm_intake_submit'

export type FormIntake = {
  /** When the person signed up, for a signup: it says so without confirming. Null asserts no consent at all. */
  consentAt: string | null
  /** The mapped values by attribute, the phone among them under `phoneKey`. */
  data: Readonly<Record<string, unknown>>
  email: string
  form: { id: string; kind: 'contact_form' | 'signup_form'; name: string }
  occurredAt: string
  phoneKey: string | null
  /** The submission's or the signup's own id. */
  rowId: string
}

export type IntakeAnswer =
  | { kind: 'written'; recordId: string }
  /** The email and the phone point at different people: DeepCRM holds it until somebody decides who this is. */
  | { kind: 'undecided' }
  | { kind: 'refused'; refusal: ConsentRefusal }
  | { kind: 'unavailable'; reason: string }

const SOURCE_NAME_CHARACTERS = 120

/** A form's name as DeepCRM takes a source's: one line, with no control or direction characters. */
const sourceName = (form: FormIntake['form']): string =>
  form.name.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]+/gu, ' ').trim()
    // A cut through an emoji would leave half a character, which DeepCRM cannot store.
    .slice(0, SOURCE_NAME_CHARACTERS).replace(/[\uD800-\uDBFF]$/, '').trim() || form.id

type IntakeArguments = {
  activity: Record<string, unknown>
  consent?: Record<string, unknown>
  data: Record<string, unknown>
  email: string
  object_type?: string
  phone?: string
  source: Record<string, unknown>
}

const intakeArguments = (authority: DeepCrmConsentAuthority, intake: FormIntake): IntakeArguments => {
  const name = sourceName(intake.form)
  const data = { ...intake.data }
  const phone = intake.phoneKey === null ? undefined : data[intake.phoneKey]
  if (intake.phoneKey !== null) delete data[intake.phoneKey]
  return {
    // The form's name alone: an answer that names no CRM property stays in Nessie.
    activity: {
      kind: intake.form.kind === 'contact_form' ? 'message' : 'custom', occurred_at: intake.occurredAt, subject: name,
    },
    ...(intake.consentAt === null ? {} : {
      consent: { at: intake.consentAt, source: 'signup_form', state: 'not_confirmed' },
    }),
    data,
    email: intake.email,
    ...(authority.objectType ? { object_type: authority.objectType } : {}),
    ...(typeof phone === 'string' ? { phone } : {}),
    source: { id: intake.form.id, kind: intake.form.kind, name },
  }
}

/** One key per row and what it says, so every try of one submission is one write. */
const intakeKey = (rowId: string, args: IntakeArguments): string =>
  `nessie-intake-${createHash('sha256').update(JSON.stringify([rowId, args])).digest('hex').slice(0, 40)}`

/** The inputs a refusal names, by DeepCRM's own JSON pointers or its `attribute`. */
const refusedInputs = (structured: Record<string, unknown> | null): string[] => {
  const issues = Array.isArray(structured?.issues) ? structured.issues as unknown[] : []
  const paths = issues.flatMap((issue) => {
    const path = issue && typeof issue === 'object' ? (issue as { path?: unknown }).path : null
    return typeof path === 'string' ? [path.replace(/^\/(?:data\/)?/, '')] : []
  })
  return typeof structured?.attribute === 'string' ? [...paths, structured.attribute] : paths
}

/** The arguments without the values the refusal names; null when it names none that can be left out. */
const withoutRefused = (args: IntakeArguments, refused: readonly string[]): IntakeArguments | null => {
  const { phone, ...rest } = args
  const data = Object.fromEntries(Object.entries(args.data).filter(([slug]) => !refused.includes(slug)))
  const phoneRefused = phone !== undefined && refused.includes('phone')
  if (!phoneRefused && Object.keys(data).length === Object.keys(args.data).length) return null
  return { ...rest, data, ...(phone !== undefined && !phoneRefused ? { phone } : {}) }
}

/**
 * Submits it. A value DeepCRM will not take — a phone with no country code, a
 * field changed since the form was made — is left out and the rest submitted
 * again, so one bad answer never keeps the person out of the CRM.
 */
export const submitFormIntake = async (
  callFor: DeepCrmSubjectCallFor,
  authority: DeepCrmConsentAuthority,
  intake: FormIntake,
): Promise<IntakeAnswer> => {
  let args = intakeArguments(authority, intake)
  for (;;) {
    const answer = await callDeepCrmAsSubject(
      callFor, authority, DEEPCRM_INTAKE_TOOL, { ...args, idempotency_key: intakeKey(intake.rowId, args) })
    if (answer.kind === 'unavailable') return answer
    if (answer.kind === 'complete') {
      const recordId = answer.structured?.record_id
      if (typeof recordId === 'string' && recordId) return { kind: 'written', recordId }
      return answer.structured?.outcome === 'pending'
        ? { kind: 'undecided' }
        : { kind: 'unavailable', reason: 'DeepCRM answered an intake with no outcome' }
    }
    const fewer = answer.refusal === 'invalid' ? withoutRefused(args, refusedInputs(answer.structured)) : null
    if (!fewer) return { kind: 'refused', refusal: answer.refusal }
    const left = [...Object.keys(args.data).filter((slug) => !(slug in fewer.data)), ...(args.phone && !fewer.phone ? ['phone'] : [])]
    console.warn(`[worker.forms] the CRM refused ${left.join(', ')} of ${intake.form.kind} ${intake.rowId}; submitted without`)
    args = fewer
  }
}
