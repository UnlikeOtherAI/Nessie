import {
  ClientRecordReferenceSchema,
  ClientObservationPeriodSchema,
  ClientCalendarDateSchema,
  type ClientProfileMapping,
  type CrmRecord,
} from '@nessie/schemas'
import type { CrmAuthorityProvider } from './authority-provider.js'
import { CLIENT_PROFILE_OBJECTS } from './profile-definitions.js'
import { CrmRecordError } from './provider.js'

const sameReference = (a: unknown, b: unknown) => {
  const first = ClientRecordReferenceSchema.safeParse(a)
  const second = ClientRecordReferenceSchema.safeParse(b)
  return (
    first.success &&
    second.success &&
    first.data.objectId === second.data.objectId &&
    first.data.recordId === second.data.recordId
  )
}

export const validateProfileValues = async (input: {
  objectId: string
  record?: CrmRecord
  values: Record<string, unknown>
  mapping: ClientProfileMapping | null
  provider: CrmAuthorityProvider
}) => {
  if (!input.mapping) return
  const mapping = input.mapping
  const values = { ...input.record?.values, ...input.values }
  const spec = CLIENT_PROFILE_OBJECTS.find((object) => mapping.objects[object.role] === input.objectId)
  if (
    spec?.fields.some(
      (field) =>
        field.required &&
        (!input.record || Object.hasOwn(input.values, field.key)) &&
        (values[field.key] == null || values[field.key] === ''),
    )
  ) {
    throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
  }
  if (input.objectId === mapping.objects.affiliation && !values.business && !values.location) {
    throw new CrmRecordError(400, 'CRM_AFFILIATION_PLACE_REQUIRED')
  }
  if (
    input.objectId === mapping.objects.financial_observation &&
    input.record &&
    ['metric', 'entity'].some(
      (key) =>
        Object.hasOwn(input.values, key) &&
        (key === 'metric'
          ? input.values[key] !== input.record!.values[key]
          : !sameReference(input.values[key], input.record!.values[key])),
    )
  ) {
    throw new CrmRecordError(400, 'CRM_OBSERVATION_IDENTITY_IMMUTABLE')
  }
  if (input.objectId === mapping.objects.financial_observation) {
    if (
      !ClientObservationPeriodSchema.safeParse({
        periodStart: values.period_start,
        periodEnd: values.period_end,
        observedOn: values.observed_on,
      }).success
    )
      throw new CrmRecordError(400, 'CRM_PERIOD_INVALID')
  }
  if (
    input.objectId === mapping.objects.affiliation &&
    values.start_date &&
    values.end_date &&
    (!ClientCalendarDateSchema.safeParse(values.start_date).success ||
      !ClientCalendarDateSchema.safeParse(values.end_date).success ||
      String(values.start_date) > String(values.end_date))
  )
    throw new CrmRecordError(400, 'CRM_PERIOD_INVALID')
  if (
    input.objectId === mapping.objects.business &&
    Object.hasOwn(input.values, 'current_turnover') &&
    input.values.current_turnover !== null
  ) {
    const reference = ClientRecordReferenceSchema.safeParse(input.values.current_turnover)
    if (
      !reference.success ||
      !input.record ||
      reference.data.objectId !== mapping.objects.financial_observation
    ) {
      throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
    }
    const observation = await (
      await input.provider.record(reference.data.objectId)
    ).get(reference.data.recordId)
    const entity = ClientRecordReferenceSchema.safeParse(observation.values.entity)
    if (
      observation.redactedKeys.includes('entity') ||
      observation.values.metric !== 'turnover' ||
      !entity.success ||
      entity.data.objectId !== input.objectId ||
      entity.data.recordId !== input.record.id
    ) {
      throw new CrmRecordError(400, 'CRM_TURNOVER_SELECTION_INVALID')
    }
  }
}
