import { z } from 'zod/v4'
import { readProviderJson } from './first-party-http.js'
import { operation, type ProviderOperation } from './provider-operation.js'
import type { FirstPartyCall } from '../first-party-providers.js'

const id = z.string().regex(/^[1-9][0-9]{0,19}$/)
const property = { propertyId: id }
const item = { ...property, resourceId: id }
const page = { ...property, pageToken: z.string().max(2000).optional() }
const send = (connection: FirstPartyCall, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  readProviderJson({ provider: 'Google Analytics', url: `https://analyticsadmin.googleapis.com/v1beta/properties${path}`,
    method, body, accessToken: connection.accessToken, http: connection.http })

const propertyFields = {
  displayName: z.string().min(1).max(100), timeZone: z.string().min(1).max(128),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).optional(), industryCategory: z.string().regex(/^[A-Z_]+$/).optional(),
}

const patch = (connection: FirstPartyCall, path: string, changes: Record<string, unknown>) => {
  const keys = Object.keys(changes).map(field => field === 'webStreamData' ? 'webStreamData.defaultUri' : field)
  if (!keys.length) return Promise.resolve({ success: false, output: 'Supply at least one field to update.' })
  return send(connection, 'PATCH', `${path}?updateMask=${keys.join(',')}`, changes)
}

const metricRestrictionsError = (fields: Record<string, unknown>) => {
  const types = fields.restrictedMetricType
  if (fields.measurementUnit === 'CURRENCY' && !(Array.isArray(types) && types.length)) {
    return 'Choose COST_DATA or REVENUE_DATA for a currency metric.'
  }
  if (fields.measurementUnit && fields.measurementUnit !== 'CURRENCY' && Array.isArray(types) && types.length) {
    return 'A non-currency metric requires an empty restrictedMetricType.'
  }
  return null
}

const definitions = [
  operation('property_get', 'Read GA4 property', 'Get the settings of one GA4 property.', 'read', property,
    (args, c) => send(c, 'GET', `/${args.propertyId}`)),
  operation('property_create', 'Create GA4 property', 'Create a property in the selected Analytics account.', 'write',
    { accountId: id, ...propertyFields }, ({ accountId, ...fields }, c) => send(c, 'POST', '', { parent: `accounts/${accountId}`, ...fields })),
  operation('property_update', 'Update GA4 property', 'Change the supplied property settings.', 'write',
    { ...property, changes: z.strictObject(propertyFields).partial() }, (args, c) => patch(c, `/${args.propertyId}`, args.changes)),
  operation('property_delete', 'Trash GA4 property', 'Move this property to the Google Analytics trash.', 'write', property,
    (args, c) => send(c, 'DELETE', `/${args.propertyId}`)),
]

/** These Admin API collections share resource names, cursor pagination and field-mask updates. */
function collection<S extends z.ZodRawShape, U extends z.ZodRawShape>(
  path: string, tool: string, label: string, create: S, update: U, removal: 'archive' | 'delete',
  validate?: (fields: Record<string, unknown>) => string | null,
): ProviderOperation[] {
  const base = (propertyId: string) => `/${propertyId}/${path}`
  return [
    operation(`${tool}_list`, `List GA4 ${label} records`, 'List records for this property. Continue with nextPageToken.', 'read', page,
      (a, c) => send(c, 'GET', base(a.propertyId) + '?' + new URLSearchParams({ pageSize: '100', ...(a.pageToken ? { pageToken: a.pageToken } : {}) }))),
    operation(`${tool}_get`, `Read GA4 ${label}`, 'Read one record by property and resource ID.', 'read', item,
      (a, c) => send(c, 'GET', `${base(a.propertyId)}/${a.resourceId}`)),
    operation(`${tool}_create`, `Create GA4 ${label}`, 'Create a record on this property.', 'write',
      { ...property, fields: z.strictObject(create) }, async (a, c) => {
        const error = validate?.(a.fields)
        return error ? { success: false, output: error } : send(c, 'POST', base(a.propertyId), a.fields)
      }),
    operation(`${tool}_update`, `Update GA4 ${label}`, 'Update only the specified fields.', 'write',
      { ...item, changes: z.strictObject(update).partial() }, async (a, c) => {
        const error = validate?.(a.changes)
        if (error) return { success: false, output: error }
        const changes = a.changes as Record<string, unknown>
        // Changing away from currency must clear any existing Google access restriction in the same patch.
        const fields = validate === metricRestrictionsError && changes.measurementUnit && changes.measurementUnit !== 'CURRENCY'
          ? { ...changes, restrictedMetricType: [] } : changes
        return patch(c, `${base(a.propertyId)}/${a.resourceId}`, fields)
      }),
    operation(`${tool}_${removal}`, `${removal === 'archive' ? 'Archive' : 'Delete'} GA4 ${label}`, `Apply this action to one ${label}.`, 'write', item,
      (a, c) => removal === 'archive'
        ? send(c, 'POST', `${base(a.propertyId)}/${a.resourceId}:archive`, {})
        : send(c, 'DELETE', `${base(a.propertyId)}/${a.resourceId}`)),
  ]
}

const eventFields = {
  countingMethod: z.enum(['ONCE_PER_EVENT', 'ONCE_PER_SESSION']),
  defaultValue: z.strictObject({ numericValue: z.number(), currencyCode: z.string().regex(/^[A-Z]{3}$/) }).optional(),
}
const customFields = { displayName: z.string().min(1).max(82), description: z.string().max(150).optional() }
const parameterName = z.string().min(1).max(100)
const dimensionFields = { ...customFields, disallowAdsPersonalization: z.boolean().optional() }
const metricFields = { ...customFields, measurementUnit: z.enum(['STANDARD', 'CURRENCY', 'FEET', 'METERS', 'KILOMETERS',
  'MILES', 'MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS']),
  restrictedMetricType: z.array(z.enum(['COST_DATA', 'REVENUE_DATA'])).max(2).optional(),
}
const streamFields = {
  displayName: z.string().min(1).max(100), webStreamData: z.strictObject({ defaultUri: z.url().max(2048) }),
}
export const analyticsAdminOperations = [
  ...definitions,
  ...collection('keyEvents', 'key_event', 'key event', { eventName: parameterName, ...eventFields }, eventFields, 'delete'),
  ...collection('customDimensions', 'custom_dimension', 'custom dimension',
    { parameterName, scope: z.enum(['EVENT', 'USER', 'ITEM']), ...dimensionFields }, dimensionFields, 'archive'),
  ...collection('customMetrics', 'custom_metric', 'custom metric',
    { parameterName, scope: z.literal('EVENT'), ...metricFields }, metricFields, 'archive', metricRestrictionsError),
  ...collection('dataStreams', 'data_stream', 'data stream', { type: z.literal('WEB_DATA_STREAM'), ...streamFields },
    streamFields, 'delete'),
]
