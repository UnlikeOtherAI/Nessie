import { z } from 'zod'
import { contrastRatio } from './colour.js'
import { evaluateOrganizationTheme, THEME_TOKENS } from './organization-theme.js'

export const THEME_CATALOG_KEY = 'appearance.themeCatalog'
export const CUSTOM_THEME_LIMIT = 20
export const CUSTOM_THEME_LOGO_MAX_BYTES = 32 * 1024
export const CUSTOM_THEME_CATALOG_MAX_BYTES = 3 * 1024 * 1024
export const BuiltInThemeSchema = z.enum([
  'organization', 'nessie', 'nebula', 'midnight', 'daylight', 'blckwhte', 'forest',
  'ocean', 'sunset', 'rose', 'graphite', 'sandstone', 'contrast', 'system',
])
export const ThemeChoiceSchema = z.union([
  BuiltInThemeSchema, z.string().regex(/^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    .transform((value) => value as `custom:${string}`),
  z.literal('team-default'),
])
export type ThemeChoice = z.infer<typeof ThemeChoiceSchema>
const opaque = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour.').transform((value) => value.toLowerCase())
const colour = z.union([opaque, z.object({
  hex: opaque, alpha: z.number().min(0).max(1),
}).strict()])
const transparent = new Set([
  'line', 'accent-soft', 'panel-soft', 'success-soft', 'success-border', 'danger-soft',
  'danger-border', 'warning-soft', 'warning-border', 'info-soft', 'info-border',
  'overlay-weak', 'overlay', 'overlay-strong', 'scrim-weak', 'scrim', 'scrim-strong',
])
const colors = z.object(Object.fromEntries(THEME_TOKENS.map((key) =>
  [key, transparent.has(key) ? colour : opaque])) as Record<typeof THEME_TOKENS[number], typeof colour>).strict()
const palette = z.object({ appearance: z.enum(['light', 'dark']), colors }).strict()
const checkPalette = (theme: z.infer<typeof palette>, ctx: z.RefinementCtx, prefix: string[] = []) => {
  for (const [text, surface, floor] of [
    ['tx', 'main', 4.5], ['tx', 'panel', 4.5], ['tx2', 'main', 4.5], ['tx3', 'main', 4.5],
    ['tx', 'sb', 4.5], ['tx', 'rail', 4.5], ['tx2', 'panel', 4.5], ['tx2', 'sb', 4.5], ['tx2', 'rail', 4.5],
    ['tx3', 'panel', 4.5], ['tx3', 'sb', 4.5], ['tx3', 'rail', 4.5],
    ['lnk', 'main', 4.5], ['lnk', 'panel', 4.5], ['on-accent', 'accent', 4.5],
    ['accent', 'main', 3], ['danger-text', 'main', 4.5],
  ] as const) {
    const a = theme.colors[text], b = theme.colors[surface]
    if (typeof a === 'string' && typeof b === 'string' && contrastRatio(a, b) < floor) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...prefix, 'colors', text],
        message: `${text} needs ${floor}:1 contrast on ${surface}.` })
    }
  }
}
const font = z.enum(['system', 'sans-serif', 'serif', 'monospace', 'source-serif'])
const weight = z.number().int().min(100).max(900).multipleOf(100)
export const CustomThemeManifestSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(60),
  appearance: z.enum(['light', 'dark']),
  logos: z.object({ organization: z.literal('organization.png').optional(), team: z.literal('team.png').optional() })
    .strict().refine((logos) => Boolean(logos.organization || logos.team), 'Reference at least one logo.').optional(),
  colors,
  navigation: palette.optional(),
  typography: z.object({
    body: font.optional(), display: font.optional(), documentTitle: font.optional(), mono: font.optional(),
    baseSize: z.number().min(0.75).max(1.25).optional(),
    lineHeight: z.number().min(1.2).max(2).optional(),
    normal: weight.optional(), medium: weight.optional(), semibold: weight.optional(), bold: weight.optional(),
  }).strict().optional(),
  radii: z.object({
    sm: z.number().min(0).max(40).optional(), md: z.number().min(0).max(40).optional(),
    lg: z.number().min(0).max(40).optional(), xl: z.number().min(0).max(40).optional(),
    panel: z.number().min(0).max(40).optional(),
  }).strict().optional(),
  spacing: z.object({ pageGutter: z.number().min(0.5).max(2) }).strict().optional(),
  motion: z.object({
    fast: z.number().int().min(0).max(500).optional(), base: z.number().int().min(0).max(500).optional(),
    easing: z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']).optional(),
  }).strict().optional(),
}).strict().superRefine((theme, ctx) => {
  checkPalette(theme, ctx)
  if (theme.navigation) checkPalette(theme.navigation, ctx, ['navigation'])
})
export type CustomThemeManifest = z.infer<typeof CustomThemeManifestSchema>
export const CustomThemeLogoSchema = z.object({
  data: z.string().min(1).max(Math.ceil(CUSTOM_THEME_LOGO_MAX_BYTES / 3) * 4)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  width: z.number().int().min(1).max(1024), height: z.number().int().min(1).max(256),
}).strict()
export type CustomThemeLogo = z.infer<typeof CustomThemeLogoSchema>
export const CustomThemeLogoDataUriSchema = z.string().max(Math.ceil(CUSTOM_THEME_LOGO_MAX_BYTES / 3) * 4 + 22)
  .regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/)
const content = z.object({ manifest: CustomThemeManifestSchema,
  logos: z.object({ organization: CustomThemeLogoSchema.optional(), team: CustomThemeLogoSchema.optional() }).strict()
    .refine((logos) => Boolean(logos.organization || logos.team), 'Include at least one logo.').optional(),
}).strict()
const logoMatchesManifest = (theme: z.infer<typeof content>) => (['organization', 'team'] as const)
  .every((kind) => Boolean(theme.manifest.logos?.[kind]) === Boolean(theme.logos?.[kind]))
export const CustomThemeUploadSchema = content.refine(logoMatchesManifest, 'Logos must match their manifest references.')
export type CustomThemeUpload = z.infer<typeof CustomThemeUploadSchema>
export const UploadedThemeSchema = content.extend({
  id: z.string().uuid(), scope: z.enum(['organization', 'team']),
}).refine(logoMatchesManifest, 'Logos must match their manifest references.')
export type UploadedTheme = z.infer<typeof UploadedThemeSchema>
export const ThemeCatalogSchema = z.object({
  themes: z.array(UploadedThemeSchema).max(CUSTOM_THEME_LIMIT),
  default: ThemeChoiceSchema.nullable(),
}).strict()
export const ThemeSettingsSchema = z.object({
  themes: z.array(UploadedThemeSchema).max(CUSTOM_THEME_LIMIT * 2),
  organizationDefault: ThemeChoiceSchema.nullable(), teamDefault: ThemeChoiceSchema.nullable(),
  effectiveDefault: ThemeChoiceSchema, canManageOrganization: z.boolean(), canManageTeam: z.boolean(),
}).strict()
export type ThemeSettings = z.infer<typeof ThemeSettingsSchema>
export const customThemeColour = (value: z.infer<typeof colour>): string => typeof value === 'string' ? value
  : `rgba(${parseInt(value.hex.slice(1, 3), 16)},${parseInt(value.hex.slice(3, 5), 16)},`
    + `${parseInt(value.hex.slice(5, 7), 16)},${value.alpha})`
export const customThemeNavigation = (manifest: CustomThemeManifest) => manifest.navigation ?? manifest
const fonts = {
  system: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif',
  'sans-serif': 'Arial,sans-serif', serif: 'Georgia,serif', monospace: 'ui-monospace,monospace',
  'source-serif': '"Source Serif 4 Variable",Georgia,serif',
}
export const customThemeCss = (theme: UploadedTheme): string => {
  const m = theme.manifest
  const navigation = m.navigation ?? m
  const declarations = THEME_TOKENS.map((key) =>
    `--navigation-${key}:${customThemeColour(navigation.colors[key])};`)
  declarations.push(`--navigation-color-scheme:${navigation.appearance};`)
  declarations.push(...THEME_TOKENS.map((key) => `--${key}:${customThemeColour(m.colors[key])};`))
  const add = (key: string, value: string | number | undefined, unit = '') => {
    if (value !== undefined) declarations.push(`--${key}:${value}${unit};`)
  }
  for (const [field, token] of Object.entries({ body: 'body', display: 'display',
    documentTitle: 'document-title', mono: 'mono' }) as ['body' | 'display' | 'documentTitle' | 'mono', string][]) {
    const value = m.typography?.[field]
    if (value && typeof value === 'string') add(`font-family-${token}`, fonts[value as keyof typeof fonts])
  }
  add('font-size-base', m.typography?.baseSize, 'rem')
  add('line-height-base', m.typography?.lineHeight)
  for (const field of ['normal', 'medium', 'semibold', 'bold'] as const) {
    add(`font-weight-${field}`, m.typography?.[field])
  }
  for (const field of ['sm', 'md', 'lg', 'xl', 'panel'] as const) add(`radius-${field}`, m.radii?.[field], 'px')
  add('page-gutter', m.spacing?.pageGutter, 'rem')
  add('duration-fast', m.motion?.fast, 'ms')
  add('duration-base', m.motion?.base, 'ms')
  add('easing-standard', m.motion?.easing)
  const selector = `:root[data-theme="custom:${theme.id}"]`
  return `${selector}{color-scheme:${m.appearance};${declarations.join('')}}`
    + `@media(prefers-reduced-motion:reduce){${selector}{--duration-fast:0ms;--duration-base:0ms;}}`
}

export const exampleCustomTheme = (): CustomThemeManifest => {
  const tokens = evaluateOrganizationTheme({ appearance: 'light', accent: '#2563eb',
    surface: '#f8fafc', sidebar: null }).tokens
  return CustomThemeManifestSchema.parse({ version: 1, name: 'Example', appearance: 'light',
    colors: Object.fromEntries(Object.entries(tokens).map(([key, value]) => {
      if (value.startsWith('#')) return [key, value]
      const channels = value.match(/[\d.]+/g)!.map(Number)
      return [key, { hex: `#${channels.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`,
        alpha: channels[3] }]
    })), typography: { body: 'system', baseSize: 0.9375, lineHeight: 1.46668 },
    radii: { sm: 6, md: 10, lg: 14, xl: 20, panel: 32 }, spacing: { pageGutter: 1 },
    motion: { fast: 120, base: 200, easing: 'ease' } })
}
