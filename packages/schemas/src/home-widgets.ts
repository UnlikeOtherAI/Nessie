import { z } from 'zod'

import { homeWidgetSvgProblem } from './home-widget-svg.js'

/**
 * A Home Screen widget a person described (docs/standards/home-widgets.md).
 *
 * The design is a document, not code: an iPhone draws it with
 * `mobile/modules/nessie-chat/ios/HomeWidgets` and an Android phone with `homewidgets`
 * in the module's Android half; both read these names in `HomeWidgetDesign`. A
 * design is kept in the person's iCloud or on the server and lives longer than
 * the app that made it, so an installed app must keep reading what a newer
 * server writes: add optional fields and new node types, never rename one.
 *
 * It holds the look and which data to read. It never holds the data.
 */

export const HOME_WIDGET_VERSION = 1
export const HOME_WIDGET_SIZES = ['small', 'medium', 'large', 'extraLarge'] as const
export type HomeWidgetSize = (typeof HOME_WIDGET_SIZES)[number]

export const HOME_WIDGET_LIMITS = {
  sources: 6,
  rows: 12,
  columns: 12,
  /** Nodes in one size's layout. */
  nodes: 80,
  depth: 8,
  /** All drawings of one widget together: the design has to fit an extension with 30 MB of memory. */
  svgBytes: 60_000,
  layers: 6,
  text: 400,
  documentBytes: 160_000,
  pictureBytes: 512 * 1024,
  /** Widgets of one person in one team. */
  widgets: 60,
} as const

const Key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, 'Use a letter, then letters, digits or _.')

/** `#RRGGBB` or `#RRGGBBAA`, or one for each appearance. */
const Hex = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Write a colour as #RRGGBB or #RRGGBBAA.')
export const HomeWidgetColorSchema = z.union([Hex, z.object({ light: Hex, dark: Hex }).strict()])
export type HomeWidgetColor = z.infer<typeof HomeWidgetColorSchema>

const Svg = z.string().min(20).max(HOME_WIDGET_LIMITS.svgBytes).superRefine((svg, issue) => {
  const problem = homeWidgetSvgProblem(svg)
  if (problem) issue.addIssue({ code: 'custom', message: problem })
})

const Template = z.string().max(HOME_WIDGET_LIMITS.text)
/** A place inside Nessie, or a value that holds one. Another website is reachable only through data. */
const Link = z.string().max(600).refine(
  value => /^\/(?!\/)/.test(value) || /^\{\{\s*[\w.]+\s*\}\}$/.test(value),
  'A link is a Nessie path such as /projects, or one value such as {{meeting.url}}.')

const Common = {
  /** Draw only while this value is there: `tickets.count`, or `!tickets.count` for the opposite. */
  when: z.string().regex(/^!?[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)?$/).optional(),
  link: Link.optional(),
  width: z.number().min(1).max(800).optional(),
  height: z.number().min(1).max(400).optional(),
  /** Take the space that is left along the parent's direction. */
  grow: z.boolean().optional(),
  opacity: z.number().min(0).max(1).optional(),
}

type NodeCommon = {
  when?: string | undefined; link?: string | undefined; width?: number | undefined; height?: number | undefined
  grow?: boolean | undefined; opacity?: number | undefined
}
export type HomeWidgetNode = NodeCommon & (
  | { type: 'row' | 'column' | 'layer'; children: HomeWidgetNode[]; spacing?: number | undefined
    align?: 'start' | 'center' | 'end' | undefined; justify?: 'start' | 'center' | 'end' | undefined
    padding?: number | { x: number; y: number } | undefined; fill?: HomeWidgetColor | undefined
    radius?: number | undefined }
  | { type: 'text'; text: string; size?: number | undefined
    weight?: 'regular' | 'medium' | 'semibold' | 'bold' | 'heavy' | undefined; color?: HomeWidgetColor | undefined
    align?: 'start' | 'center' | 'end' | undefined; lines?: number | undefined
    font?: 'default' | 'rounded' | 'serif' | 'mono' | undefined; caps?: boolean | undefined }
  | { type: 'icon'; name: string; size?: number | undefined; color?: HomeWidgetColor | undefined }
  | { type: 'drawing'; svg: string }
  | { type: 'progress'; shape?: 'bar' | 'ring' | undefined; value: string; total?: string | undefined
    color?: HomeWidgetColor | undefined; track?: HomeWidgetColor | undefined; thickness?: number | undefined }
  | { type: 'chart'; shape?: 'line' | 'bars' | undefined; source: string; column: string
    color?: HomeWidgetColor | undefined }
  | { type: 'list'; source: string; max?: number | undefined; spacing?: number | undefined
    row: HomeWidgetNode; empty?: HomeWidgetNode | undefined }
  | { type: 'spacer' }
  | { type: 'divider'; color?: HomeWidgetColor | undefined }
)

const Align = z.enum(['start', 'center', 'end'])
export const HomeWidgetNodeSchema: z.ZodType<HomeWidgetNode> = z.lazy(() => {
  const stack = <T extends 'row' | 'column' | 'layer'>(type: T) => z.object({
    type: z.literal(type), children: z.array(HomeWidgetNodeSchema).max(24),
    spacing: z.number().min(0).max(60).optional(),
    align: Align.optional(), justify: Align.optional(),
    padding: z.union([z.number().min(0).max(60),
      z.object({ x: z.number().min(0).max(60), y: z.number().min(0).max(60) }).strict()]).optional(),
    fill: HomeWidgetColorSchema.optional(), radius: z.number().min(0).max(60).optional(), ...Common,
  }).strict()
  return z.discriminatedUnion('type', [
    stack('row'), stack('column'), stack('layer'),
    z.object({ type: z.literal('text'), text: Template, size: z.number().min(8).max(96).optional(),
      weight: z.enum(['regular', 'medium', 'semibold', 'bold', 'heavy']).optional(),
      color: HomeWidgetColorSchema.optional(), align: Align.optional(),
      lines: z.number().int().min(1).max(12).optional(),
      font: z.enum(['default', 'rounded', 'serif', 'mono']).optional(), caps: z.boolean().optional(), ...Common,
    }).strict(),
    z.object({ type: z.literal('icon'), name: z.string().regex(/^[a-z0-9.]{1,60}$/),
      size: z.number().min(6).max(120).optional(), color: HomeWidgetColorSchema.optional(), ...Common }).strict(),
    z.object({ type: z.literal('drawing'), svg: Svg, ...Common }).strict(),
    z.object({ type: z.literal('progress'), shape: z.enum(['bar', 'ring']).optional(), value: Template,
      total: Template.optional(), color: HomeWidgetColorSchema.optional(), track: HomeWidgetColorSchema.optional(),
      thickness: z.number().min(1).max(40).optional(), ...Common }).strict(),
    z.object({ type: z.literal('chart'), shape: z.enum(['line', 'bars']).optional(), source: Key, column: Key,
      color: HomeWidgetColorSchema.optional(), ...Common }).strict(),
    z.object({ type: z.literal('list'), source: Key, max: z.number().int().min(1).max(HOME_WIDGET_LIMITS.rows).optional(),
      spacing: z.number().min(0).max(40).optional(), row: HomeWidgetNodeSchema, empty: HomeWidgetNodeSchema.optional(),
      ...Common }).strict(),
    z.object({ type: z.literal('spacer'), ...Common }).strict(),
    z.object({ type: z.literal('divider'), color: HomeWidgetColorSchema.optional(), ...Common }).strict(),
  ])
})

const Scalar = z.union([z.string().max(600), z.number(), z.boolean(), z.null()])
export type HomeWidgetScalar = z.infer<typeof Scalar>
const Record1 = z.record(Key, Scalar)

/** One read: a Nessie tool, what to ask it, and the values to keep from its answer. */
export const HomeWidgetSourceSchema = z.object({
  id: Key,
  tool: z.string().min(1).max(120),
  arguments: z.record(z.unknown()).default({}),
  /** Name → JMESPath over the tool's answer; each must give one value. */
  values: z.record(Key, z.string().min(1).max(600)).optional(),
  /** A list from the answer: `at` finds it, `columns` read one item. */
  rows: z.object({
    at: z.string().min(1).max(600),
    columns: z.record(Key, z.string().min(1).max(300)),
    max: z.number().int().min(1).max(HOME_WIDGET_LIMITS.rows).optional(),
  }).strict().optional(),
}).strict().refine(source => source.values || source.rows, 'Give values, rows or both.')
export type HomeWidgetSource = z.infer<typeof HomeWidgetSourceSchema>

export const HomeWidgetBackgroundSchema = z.object({
  color: HomeWidgetColorSchema,
  /** A second colour the first one runs into, at an angle in degrees: 0 goes right, 90 goes down. */
  gradient: z.object({ to: HomeWidgetColorSchema, angle: z.number().min(0).max(360).optional() }).strict().optional(),
  /** Bottom first. A drawing stretches as its own preserveAspectRatio says. */
  layers: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('drawing'), svg: Svg, opacity: z.number().min(0).max(1).optional() }).strict(),
    z.object({
      type: z.literal('picture'),
      /** The part that must stay in view when a size crops the picture; 0 to 1 from the top left. */
      focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict().optional(),
      opacity: z.number().min(0).max(1).optional(),
    }).strict(),
    z.object({ type: z.literal('shade'), from: HomeWidgetColorSchema, to: HomeWidgetColorSchema,
      angle: z.number().min(0).max(360).optional() }).strict(),
  ])).max(HOME_WIDGET_LIMITS.layers).optional(),
}).strict()
export type HomeWidgetBackground = z.infer<typeof HomeWidgetBackgroundSchema>

/** What one source gave: single values, rows, or that it could not be read. */
export const HomeWidgetSourceContentSchema = z.object({
  values: Record1.optional(),
  rows: z.array(Record1).max(HOME_WIDGET_LIMITS.rows).optional(),
  error: z.enum(['no_access', 'unavailable', 'changed']).optional(),
}).strict()
export type HomeWidgetSourceContent = z.infer<typeof HomeWidgetSourceContentSchema>
export const HomeWidgetContentSchema = z.object({
  fetchedAt: z.string().datetime(),
  sources: z.record(Key, HomeWidgetSourceContentSchema),
}).strict()
export type HomeWidgetContent = z.infer<typeof HomeWidgetContentSchema>

const DesignShape = z.object({
  version: z.literal(HOME_WIDGET_VERSION),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(160).optional(),
  /** Where a tap on the widget goes when nothing under the finger has a link of its own. */
  link: Link.optional(),
  /** The colour of words and icons that name none, over this background. */
  ink: HomeWidgetColorSchema,
  background: HomeWidgetBackgroundSchema,
  data: z.array(HomeWidgetSourceSchema).max(HOME_WIDGET_LIMITS.sources).default([]),
  /** Invented values with the same names, for a preview before any data is read. */
  sample: z.record(Key, HomeWidgetSourceContentSchema.omit({ error: true })).default({}),
  /**
   * A person resizes a widget on the Home Screen by its corner, and iOS then
   * asks for another of these. So the three every device has are required; an
   * iPad's extra large falls back to large.
   */
  layouts: z.object({
    small: HomeWidgetNodeSchema, medium: HomeWidgetNodeSchema,
    large: HomeWidgetNodeSchema, extraLarge: HomeWidgetNodeSchema.optional(),
  }).strict(),
}).strict()

export type HomeWidgetDesign = z.infer<typeof DesignShape>

const childrenOf = (node: HomeWidgetNode): HomeWidgetNode[] => {
  if (node.type === 'row' || node.type === 'column' || node.type === 'layer') return node.children
  if (node.type === 'list') return node.empty ? [node.row, node.empty] : [node.row]
  return []
}
const measure = (node: HomeWidgetNode): { nodes: number; depth: number } => {
  const parts = childrenOf(node).map(measure)
  return { nodes: 1 + parts.reduce((sum, part) => sum + part.nodes, 0),
    depth: 1 + Math.max(0, ...parts.map(part => part.depth)) }
}

export const HOME_WIDGET_TEMPLATE =
  /\{\{\s*([a-zA-Z]\w*)(?:\.([a-zA-Z]\w*))?\s*(?:\|\s*([a-z]+)(?::([\w-]+))?\s*)?\}\}/g
export const HOME_WIDGET_FORMATS = ['number', 'compact', 'percent', 'currency', 'time', 'date', 'weekday', 'day',
  'relative', 'timer', 'initials'] as const

/** Every value a layout names, with where it stands, and whether a row is around it. */
const references = (node: HomeWidgetNode, inRow: boolean, path: string,
  found: (problem: string, path: string) => void,
  known: (source: string, key: string | undefined, inRow: boolean) => boolean,
): void => {
  const check = (text: string | undefined, field: string) => {
    if (text === undefined) return
    const rest = text.replace(HOME_WIDGET_TEMPLATE, (
      whole, source: string, key: string | undefined, format: string | undefined,
    ) => {
      if (!known(source, key, inRow)) found(`${whole} is not a value of this widget's data.`, `${path}.${field}`)
      if (format && !(HOME_WIDGET_FORMATS as readonly string[]).includes(format)) {
        found(`${format} is not a format. Use ${HOME_WIDGET_FORMATS.join(', ')}.`, `${path}.${field}`)
      }
      return ''
    })
    if (rest.includes('{{')) found('A value is written {{source.name}} or {{source.name | format}}.', `${path}.${field}`)
  }
  check(node.link, 'link')
  if (node.when) {
    const [source, key] = node.when.replace(/^!/, '').split('.')
    if (!known(source!, key, inRow)) found(`${node.when} is not a value of this widget's data.`, `${path}.when`)
  }
  if (node.type === 'text') check(node.text, 'text')
  if (node.type === 'progress') { check(node.value, 'value'); check(node.total, 'total') }
  if (node.type === 'row' || node.type === 'column' || node.type === 'layer') {
    node.children.forEach((child, index) => references(child, inRow, `${path}.children.${index}`, found, known))
  }
  if (node.type === 'list') {
    references(node.row, true, `${path}.row`, found, (source, key) =>
      source === 'row' ? known(node.source, key, true) && key !== undefined : known(source, key, false))
    if (node.empty) references(node.empty, false, `${path}.empty`, found, known)
  }
}

const drawings = (design: HomeWidgetDesign): string[] => {
  const inside = (node: HomeWidgetNode): string[] =>
    [...(node.type === 'drawing' ? [node.svg] : []), ...childrenOf(node).flatMap(inside)]
  return [...(design.background.layers ?? []).flatMap(layer => layer.type === 'drawing' ? [layer.svg] : []),
    ...HOME_WIDGET_SIZES.flatMap(size => design.layouts[size] ? inside(design.layouts[size]) : [])]
}

export const HomeWidgetDesignSchema = DesignShape.superRefine((design, context) => {
  const issue = (message: string, path: (string | number)[]) => context.addIssue({ code: 'custom', message, path })
  if ((design.background.layers ?? []).filter(layer => layer.type === 'picture').length > 1) {
    issue('A widget has one picture.', ['background', 'layers'])
  }
  const sources = new Map(design.data.map(source => [source.id, source]))
  if (sources.size !== design.data.length) issue('Each source needs an id of its own.', ['data'])
  if (sources.has('row')) issue('row is the item of a list. Name the source something else.', ['data'])
  for (const source of design.data) {
    const sample = design.sample[source.id]
    if (!sample) issue(`Give sample values for ${source.id}.`, ['sample'])
    const missing = [...Object.keys(source.values ?? {}).filter(key => sample?.values?.[key] === undefined),
      ...(source.rows && !sample?.rows?.length ? ['rows'] : [])]
    if (sample && missing.length) issue(`The sample of ${source.id} lacks ${missing.join(', ')}.`, ['sample', source.id])
  }
  const known = (id: string, key: string | undefined, inRow: boolean): boolean => {
    if (id === 'now') return key === undefined
    const source = sources.get(id)
    if (!source) return false
    if (key === undefined) return source.rows !== undefined
    return inRow ? source.rows?.columns[key] !== undefined : key === 'count' && source.rows !== undefined
      || source.values?.[key] !== undefined
  }
  const listed = (node: HomeWidgetNode, path: string): void => {
    if (node.type === 'list' || node.type === 'chart') {
      const source = sources.get(node.source)
      if (!source?.rows) issue(`${node.source} has no rows.`, path.split('.'))
      else if (node.type === 'chart' && !source.rows.columns[node.column]) {
        issue(`${node.source} has no column ${node.column}.`, path.split('.'))
      }
    }
    childrenOf(node).forEach((child, index) => listed(child, `${path}.${index}`))
  }
  for (const size of HOME_WIDGET_SIZES) {
    const layout = design.layouts[size]
    if (!layout) continue
    const { nodes, depth } = measure(layout)
    if (nodes > HOME_WIDGET_LIMITS.nodes) issue(`${nodes} parts are too many; the limit is ${HOME_WIDGET_LIMITS.nodes}.`, ['layouts', size])
    if (depth > HOME_WIDGET_LIMITS.depth) issue(`Parts are nested ${depth} deep; the limit is ${HOME_WIDGET_LIMITS.depth}.`, ['layouts', size])
    listed(layout, `layouts.${size}`)
    references(layout, false, `layouts.${size}`, (problem, path) => issue(problem, path.split('.')), known)
  }
  const bytes = drawings(design).reduce((sum, svg) => sum + svg.length, 0)
  if (bytes > HOME_WIDGET_LIMITS.svgBytes) issue(`The drawings are ${bytes} characters together; the limit is ${HOME_WIDGET_LIMITS.svgBytes}.`, ['background'])
})

// ── What the phone and the API say to each other ────────────────────────────

/** The reads of the widgets on one device, sent when the app opens and when a design changes. */
export const HomeWidgetFeedBodySchema = z.object({
  installationId: z.string().uuid(),
  widgets: z.array(z.object({
    id: z.string().uuid(), data: z.array(HomeWidgetSourceSchema).max(HOME_WIDGET_LIMITS.sources),
  }).strict()).max(HOME_WIDGET_LIMITS.widgets),
}).strict()
export const HomeWidgetFeedSchema = z.object({ key: z.string(), expiresAt: z.string().datetime() })
export type HomeWidgetFeed = z.infer<typeof HomeWidgetFeedSchema>

const Zone = z.string().min(1).max(100).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
}, 'Unknown time zone.')
export const HomeWidgetContentQuerySchema = z.object({ timeZone: Zone }).strict()
export const HomeWidgetPreviewBodySchema = z.object({
  timeZone: Zone, data: z.array(HomeWidgetSourceSchema).max(HOME_WIDGET_LIMITS.sources),
}).strict()

export const HomeWidgetDesignBodySchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(8_000) }).strict())
    .min(1).max(60),
  /** The design open beside the chat; absent for a new one. */
  design: HomeWidgetDesignSchema.optional(),
  hasPicture: z.boolean().default(false),
  timeZone: Zone,
  language: z.string().min(2).max(20),
  /** What draws it. An app from before Android had widgets names nothing and is an iPhone. */
  platform: z.enum(['ios', 'android']).default('ios'),
}).strict()
export type HomeWidgetDesignBody = z.infer<typeof HomeWidgetDesignBodySchema>

// ── Where an Android phone keeps the designs; an iPhone has iCloud ───────────

/** Milliseconds, as the phone that made the change counts them. */
const ChangedAt = z.coerce.number().int().min(1_600_000_000_000).max(9_999_999_999_999)

export const HomeWidgetSavedSchema = z.object({
  id: z.string().uuid(),
  changedAt: z.number(),
  /** Null once it was deleted. */
  design: HomeWidgetDesignSchema.nullable(),
  pictureId: z.string().uuid().nullable(),
}).strict()
export type HomeWidgetSaved = z.infer<typeof HomeWidgetSavedSchema>

export const HomeWidgetSaveBodySchema = z.object({
  changedAt: ChangedAt,
  design: HomeWidgetDesignSchema.refine(
    design => JSON.stringify(design).length <= HOME_WIDGET_LIMITS.documentBytes, 'The design is too large.'),
  /** The painted background. `data` is left out when the server has this picture already. */
  picture: z.object({
    id: z.string().uuid(),
    data: z.string().max(Math.ceil(HOME_WIDGET_LIMITS.pictureBytes / 3) * 4).optional(),
  }).strict().nullable(),
}).strict()
export type HomeWidgetSaveBody = z.infer<typeof HomeWidgetSaveBodySchema>

export const HomeWidgetDeleteQuerySchema = z.object({ changedAt: ChangedAt }).strict()

/** `applied` is false when another phone changed it later; `widget` is what stands now. */
export type HomeWidgetSaveResult = { applied: boolean; widget: HomeWidgetSaved }
