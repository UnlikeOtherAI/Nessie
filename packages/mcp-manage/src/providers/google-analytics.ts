import { z } from 'zod'

import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'
import { readTool } from './read-tool.js'

const propertyId = z.string().regex(/^[1-9][0-9]{0,19}$/)
const field = z.string().regex(/^[A-Za-z][A-Za-z0-9_:.\[\]]{0,255}$/)
const date = z.string().regex(/^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/)
const filter = z.object({
  fieldName: field, matchType: z.enum(['EXACT', 'BEGINS_WITH', 'ENDS_WITH', 'CONTAINS', 'FULL_REGEXP', 'PARTIAL_REGEXP']).default('EXACT'),
  value: z.string().max(2000), caseSensitive: z.boolean().default(false),
}).strict()
const report = {
  propertyId,
  dimensions: z.array(field).max(9).default([]), metrics: z.array(field).min(1).max(10),
  dimensionFilter: filter.optional(),
  limit: z.number().int().min(1).max(10_000).default(1000),
}
const inputs = {
  accounts_list: z.object({ pageToken: z.string().max(2000).optional() }).strict(),
  metadata_get: z.object({ propertyId }).strict(),
  report_run: z.object({
    ...report, startDate: date, endDate: date,
    offset: z.number().int().min(0).max(10_000_000).default(0),
    orderBy: z.object({ field: field, kind: z.enum(['dimension', 'metric']), descending: z.boolean().default(false) }).strict().optional(),
  }).strict(),
  realtime_report_run: z.object(report).strict(),
}
const propertySchema = { type: 'string', pattern: '^[1-9][0-9]{0,19}$', description: 'Numeric GA4 property ID from accounts_list.' }
const nameSchema = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_:.\\[\\]]{0,255}$' }
const reportProperties = {
  propertyId: propertySchema,
  dimensions: { type: 'array', items: nameSchema, maxItems: 9 },
  metrics: { type: 'array', items: nameSchema, minItems: 1, maxItems: 10 },
  limit: { type: 'integer', minimum: 1, maximum: 10_000, default: 1000 },
  dimensionFilter: {
    type: 'object', additionalProperties: false, required: ['fieldName', 'value'],
    properties: {
      fieldName: nameSchema, value: { type: 'string', maxLength: 2000 }, caseSensitive: { type: 'boolean', default: false },
      matchType: { type: 'string', enum: ['EXACT', 'BEGINS_WITH', 'ENDS_WITH', 'CONTAINS', 'FULL_REGEXP', 'PARTIAL_REGEXP'], default: 'EXACT' },
    },
  },
}
export const GOOGLE_ANALYTICS_TOOL_DESCRIPTORS = [
  readTool('accounts_list', 'List Analytics accounts and properties', 'List GA4 account and property summaries available to this Google account. Follow nextPageToken with pageToken.', {
    pageToken: { type: 'string', maxLength: 2000 },
  }),
  readTool('metadata_get', 'Read Analytics dimensions and metrics', 'Read supported GA4 dimensions and metrics, including property custom definitions. Use these API names when building reports.', {
    propertyId: propertySchema,
  }, ['propertyId']),
  readTool('report_run', 'Run Analytics report', 'Read a GA4 report with metrics, dimensions, dates and an optional dimension filter. Inspect rowCount and paginate with offset. Does not change Analytics configuration.', {
    ...reportProperties,
    startDate: { type: 'string', description: 'YYYY-MM-DD, today, yesterday or NdaysAgo.' },
    endDate: { type: 'string', description: 'YYYY-MM-DD, today, yesterday or NdaysAgo.' },
    offset: { type: 'integer', minimum: 0, maximum: 10_000_000, default: 0 },
    orderBy: {
      type: 'object', additionalProperties: false, required: ['field', 'kind'],
      properties: { field: nameSchema, kind: { type: 'string', enum: ['dimension', 'metric'] }, descending: { type: 'boolean', default: false } },
    },
  }, ['propertyId', 'metrics', 'startDate', 'endDate']),
  readTool('realtime_report_run', 'Run Analytics realtime report', 'Read activity in the last 30 minutes. Only realtime-compatible dimensions and metrics are accepted by Google; for example country and activeUsers.', reportProperties, ['propertyId', 'metrics']),
]

const reportBody = (args: z.infer<typeof inputs.realtime_report_run>): Record<string, unknown> => ({
  dimensions: args.dimensions.map(name => ({ name })), metrics: args.metrics.map(name => ({ name })),
  limit: String(args.limit), returnPropertyQuota: true,
  ...(args.dimensionFilter ? { dimensionFilter: { filter: {
    fieldName: args.dimensionFilter.fieldName,
    stringFilter: {
      matchType: args.dimensionFilter.matchType,
      value: args.dimensionFilter.value, caseSensitive: args.dimensionFilter.caseSensitive,
    },
  } } } : {}),
})

export const callGoogleAnalyticsTool = async (
  name: string, raw: unknown, connection: FirstPartyCall,
): Promise<FirstPartyToolResult> => {
  const send = (url: string, body?: unknown) => readProviderJson({
    provider: 'Google Analytics', url, accessToken: connection.accessToken, http: connection.http,
    ...(body === undefined ? {} : { method: 'POST', body }),
  })
  switch (name) {
    case 'accounts_list': {
      const args = inputs.accounts_list.parse(raw)
      const query = new URLSearchParams({ pageSize: '200' })
      if (args.pageToken) query.set('pageToken', args.pageToken)
      return send(`https://analyticsadmin.googleapis.com/v1beta/accountSummaries?${query}`)
    }
    case 'metadata_get': {
      const args = inputs.metadata_get.parse(raw)
      return send(`https://analyticsdata.googleapis.com/v1beta/properties/${args.propertyId}/metadata`)
    }
    case 'report_run': {
      const args = inputs.report_run.parse(raw)
      return send(`https://analyticsdata.googleapis.com/v1beta/properties/${args.propertyId}:runReport`, {
        ...reportBody(args), dateRanges: [{ startDate: args.startDate, endDate: args.endDate }],
        offset: String(args.offset),
        ...(args.orderBy ? { orderBys: [{
          desc: args.orderBy.descending,
          ...(args.orderBy.kind === 'metric' ? { metric: { metricName: args.orderBy.field } }
            : { dimension: { dimensionName: args.orderBy.field } }),
        }] } : {}),
      })
    }
    case 'realtime_report_run': {
      const args = inputs.realtime_report_run.parse(raw)
      return send(`https://analyticsdata.googleapis.com/v1beta/properties/${args.propertyId}:runRealtimeReport`, reportBody(args))
    }
    default: return { success: false, output: 'Unknown Google Analytics tool.' }
  }
}
