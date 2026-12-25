import { z } from 'zod'

/** Logical paths only: packages are never extracted into a server directory. */
export const PackagePathSchema = z.string().min(1).max(240).refine((path) => {
  const segments = path.split('/')
  return !/[\\\u0000-\u001f:\u007f]/u.test(path)
    && segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    && !segments.some((segment) => ['__proto__', 'constructor', 'prototype'].includes(segment))
}, 'A package path must be a safe relative path')

export const DOCUMENT_PACKAGE_LIMITS = {
  files: 128,
  fileChars: 131_072,
  totalChars: 2_097_152,
  operations: 64,
} as const

const PackageFilesSchema = z.record(PackagePathSchema, z.string().max(DOCUMENT_PACKAGE_LIMITS.fileChars))
  .superRefine((files, context) => {
    const entries = Object.entries(files)
    if (entries.length === 0 || entries.length > DOCUMENT_PACKAGE_LIMITS.files) {
      context.addIssue({ code: 'custom', message: 'A package needs between 1 and 128 files' })
    }
    if (entries.reduce((total, [path, content]) => total + path.length + content.length, 0)
      > DOCUMENT_PACKAGE_LIMITS.totalChars) {
      context.addIssue({ code: 'custom', message: 'Package content exceeds the size limit' })
    }
  })

/** Stored as ordinary versioned text, never ZIP bytes or generated HTML. */
export const DocumentPackageSchema = z.object({
  formatVersion: z.literal(1),
  type: z.literal('wireframe'),
  files: PackageFilesSchema,
  settings: z.object({ mode: z.enum(['card', 'line']).default('card') }).strict(),
}).strict().superRefine((value, context) => {
  for (const path of Object.keys(value.files)) {
    if (!path.startsWith('content/') || !/\.ya?ml$/u.test(path)) {
      context.addIssue({ code: 'custom', message: 'Wireframe files must be YAML inside content/' })
    }
  }
  if (!Object.keys(value.files).some((path) => /^content\/pages\/[^/]+\.ya?ml$/u.test(path))) {
    context.addIssue({ code: 'custom', message: 'A wireframe package needs a page in content/pages/' })
  }
})
export type DocumentPackage = z.infer<typeof DocumentPackageSchema>

export const WireframeRouteIndexSchema = z.object({
  spaceId: z.string(),
  parentPageId: z.string().nullable(),
  routes: z.array(z.object({ id: z.string(), file: PackagePathSchema.nullable() })),
})
export type WireframeRouteIndex = z.infer<typeof WireframeRouteIndexSchema>

export const PackageDeltaOperationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_file'), path: PackagePathSchema,
    content: z.string().max(DOCUMENT_PACKAGE_LIMITS.fileChars) }).strict(),
  // A whole file, whether or not one is there. `create_file` is for a caller that must not write over one.
  z.object({ type: z.literal('write_file'), path: PackagePathSchema,
    content: z.string().max(DOCUMENT_PACKAGE_LIMITS.fileChars) }).strict(),
  z.object({ type: z.literal('edit_file'), path: PackagePathSchema,
    find: z.string().min(1).max(DOCUMENT_PACKAGE_LIMITS.fileChars),
    replace: z.string().max(DOCUMENT_PACKAGE_LIMITS.fileChars) }).strict(),
  z.object({ type: z.literal('delete_file'), path: PackagePathSchema }).strict(),
  z.object({ type: z.literal('set_mode'), mode: z.enum(['card', 'line']) }).strict(),
])
export const PackageDeltaSchema = z.object({
  revision: z.number().int().nonnegative(),
  operations: z.array(PackageDeltaOperationSchema).min(1).max(DOCUMENT_PACKAGE_LIMITS.operations),
}).strict()
export type PackageDelta = z.infer<typeof PackageDeltaSchema>

export const parseDocumentPackage = (body: string): DocumentPackage =>
  DocumentPackageSchema.parse(JSON.parse(body) as unknown)

/** Pure, all-or-nothing preparation; the owning version writer checks revision. */
export const applyPackageDelta = (current: DocumentPackage, delta: PackageDelta): DocumentPackage => {
  const next = DocumentPackageSchema.parse(current)
  for (const operation of PackageDeltaSchema.parse(delta).operations) {
    if (operation.type === 'set_mode') {
      next.settings.mode = operation.mode
      continue
    }
    const exists = Object.hasOwn(next.files, operation.path)
    if (operation.type === 'write_file') {
      next.files[operation.path] = operation.content
    } else if (operation.type === 'create_file') {
      if (exists) throw new Error(`File already exists: ${operation.path}`)
      next.files[operation.path] = operation.content
    } else {
      if (!exists) throw new Error(`File does not exist: ${operation.path}`)
      if (operation.type === 'delete_file') {
        delete next.files[operation.path]
      } else {
        const content = next.files[operation.path]!
        const start = content.indexOf(operation.find)
        if (start < 0 || content.indexOf(operation.find, start + 1) >= 0) {
          throw new Error(`The edit must match exactly once: ${operation.path}`)
        }
        next.files[operation.path] = content.slice(0, start) + operation.replace
          + content.slice(start + operation.find.length)
      }
    }
  }
  return DocumentPackageSchema.parse(next)
}

export const DESIGN_PICTURES_MAX = 8
export const DESIGN_TARGET_HTML_MAX = 1_500
/** A part of a page, in the words the person sees and as the file writes it. */
export const DesignTargetSchema = z.object({
  label: z.string().min(1).max(120),
  html: z.string().min(1).max(DESIGN_TARGET_HTML_MAX),
}).strict()
export type DesignTarget = z.infer<typeof DesignTargetSchema>

/**
 * The design editor's explicit shared-output intent, frozen with one composer send.
 * The document is a wireframe package unless `kind` says it is an HTML file, which has no `path`.
 */
export const WireframeAuthoringContextSchema = z.object({
  pageId: z.string().uuid(),
  kind: z.literal('html').optional(),
  path: PackagePathSchema.optional(),
  /** The element the person pointed at, which “this” in their message means. */
  target: DesignTargetSchema.optional(),
  /** Pictures they added with this message: files saved beside the page, by name. */
  pictures: z.array(z.string().min(1).max(200)).max(DESIGN_PICTURES_MAX).optional(),
  shareEdits: z.literal(true),
}).strict().refine(context => !(context.kind && context.path), 'An HTML file has no package path')
export type WireframeAuthoringContext = z.infer<typeof WireframeAuthoringContextSchema>
