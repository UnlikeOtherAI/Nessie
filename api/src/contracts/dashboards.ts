import { z } from 'zod'
import { DASHBOARD_STATIC_IMPORT_FORMATS } from '@nessie/dashboard'

// A dashboard lives in a project, so its project is not optional and there is
// no `home` to disagree with it.
export const CreateDashboardBodySchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  projectId: z.string().uuid(),
}).strict()

export const CreateSourceBodySchema = z.object({
  sourceId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  origin: z.string().trim().min(1).max(300),
  path: z.string().trim().max(500).optional(),
  queryParams: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  transform: z.string().trim().min(1),
  outputColumns: z.unknown(),
  refreshMode: z.enum(['manual', 'interval']).optional(),
  intervalMinutes: z.number().int().optional(),
}).strict()

export const ImportStaticSourceBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  // The project this source is being uploaded for. It is the audience the
  // uploader is choosing, and the basis the source is recorded with — a
  // dashboard may only be fed by a source whose verified audience covers it,
  // and every dashboard is a project's. Without it an uploaded file could be
  // charted on nothing at all.
  projectId: z.string().uuid(),
  format: z.enum(DASHBOARD_STATIC_IMPORT_FORMATS),
  // XLSX is base64 over this JSON API, which expands a 256 KiB binary source
  // to at most 350 KiB before the importer rechecks the decoded byte cap.
  content: z.string().min(1).max(350 * 1024),
  // The importer re-authorizes this attachment against the live actor and
  // retains a dashboard-owned copy of its bytes. It is never a bare download.
  originalAttachmentId: z.string().uuid().optional(),
  sourceReference: z.string().trim().min(1).max(500).optional(),
  canonicalUrl: z.string().url().max(2_000).optional(),
  provenance: z.record(z.string().max(80), z.unknown()).optional(),
}).strict()

export const ProbeBodySchema = z.object({
  sourceId: z.string().uuid().optional(),
  origin: z.string().trim().max(300).optional(),
  path: z.string().trim().max(500).optional(),
  queryParams: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  transform: z.string().trim().min(1).optional(),
  outputColumns: z.unknown().optional(),
}).strict()

/**
 * Note what this schema does NOT accept: a credential reference. Only plaintext
 * arrives, exactly once, and only a server-minted ref is ever persisted.
 */
export const CredentialBodySchema = z.object({
  mode: z.enum(['bearer', 'header']),
  headerName: z.string().trim().max(64).optional(),
  plaintext: z.string().min(1).max(4096),
}).strict()

export const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

export const EmbedBodySchema = z.object({
  mode: z.enum(['live', 'static']),
  widgetId: z.string().uuid().optional(),
  widgetSnapshotId: z.string().uuid().optional(),
  targetType: z.enum(['message', 'knowledge_page_version']),
  targetId: z.string().uuid(),
}).strict()

export const GrantBodySchema = z.object({
  subjectType: z.enum(['user', 'agent', 'channel', 'team', 'project', 'knowledge_space']),
  subjectId: z.string().uuid(),
  level: z.enum(['view', 'edit']),
}).strict()
