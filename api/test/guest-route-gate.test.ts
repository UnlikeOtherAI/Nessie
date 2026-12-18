import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * Every route a project guest may call (docs/plans/2026-12-17-project-guests).
 * The auth hook refuses a guest everywhere else, so opening a route to guests
 * is a decision made here, in review, never by copying a route's config.
 */
const GUEST_ROUTES = [
  'DELETE /api/auth/sessions/:sessionId',
  'DELETE /api/v1/knowledge/annotations/:annotationId',
  'DELETE /api/v1/knowledge/pages/:pageId/presence',
  'DELETE /api/v1/messaging/threads/:threadId/messages/:messageId',
  'DELETE /api/v1/tasks/:taskId/attachments/:attachmentId',
  'DELETE /api/v1/tasks/:taskId/comments/:commentId',
  'DELETE /api/v1/tasks/projects/:projectId/boards/:boardId/columns/:columnId',
  'GET /api/auth/me',
  'GET /api/auth/sessions',
  'GET /api/hosts/address',
  'GET /api/hosts/team',
  'GET /api/v1/knowledge/latest',
  'GET /api/v1/knowledge/pages/:pageId',
  'GET /api/v1/knowledge/pages/:pageId/activity',
  'GET /api/v1/knowledge/pages/:pageId/annotations',
  'GET /api/v1/knowledge/pages/:pageId/head',
  'GET /api/v1/knowledge/pages/:pageId/info',
  'GET /api/v1/knowledge/pages/:pageId/presence',
  'GET /api/v1/knowledge/pages/:pageId/versions',
  'GET /api/v1/knowledge/recent-pages',
  'GET /api/v1/knowledge/root',
  'GET /api/v1/knowledge/shared-with-me',
  'GET /api/v1/knowledge/spaces',
  'GET /api/v1/knowledge/spaces/:spaceId',
  'GET /api/v1/knowledge/spaces/:spaceId/info',
  'GET /api/v1/knowledge/spaces/:spaceId/page-creations/:key',
  'GET /api/v1/knowledge/spaces/:spaceId/page-summaries',
  'GET /api/v1/knowledge/spaces/:spaceId/pages',
  'GET /api/v1/messaging/channels',
  'GET /api/v1/messaging/channels/:channelId',
  'GET /api/v1/messaging/channels/:channelId/members',
  'GET /api/v1/messaging/channels/unread',
  'GET /api/v1/messaging/push/web/config',
  'GET /api/v1/messaging/threads/:threadId/messages',
  'GET /api/v1/messaging/threads/:threadId/messages/:messageId',
  'GET /api/v1/tasks',
  'GET /api/v1/tasks/:taskId',
  'GET /api/v1/tasks/:taskId/activity',
  'GET /api/v1/tasks/:taskId/attachments',
  'GET /api/v1/tasks/:taskId/checklist',
  'GET /api/v1/tasks/:taskId/comments',
  'GET /api/v1/tasks/assignees',
  'GET /api/v1/tasks/projects',
  'GET /api/v1/tasks/projects/:projectId',
  'GET /api/v1/tasks/projects/:projectId/boards',
  'GET /api/v1/tasks/projects/:projectId/boards/:boardId/tasks',
  'GET /api/v1/tasks/projects/:projectId/members',
  'GET /api/v1/tasks/projects/directory',
  'GET /api/v1/tasks/projects/search',
  'PATCH /api/auth/me/preferences',
  'PATCH /api/v1/knowledge/annotations/:annotationId',
  'PATCH /api/v1/knowledge/pages/:pageId',
  'PATCH /api/v1/messaging/threads/:threadId/messages/:messageId',
  'PATCH /api/v1/tasks/:taskId',
  'PATCH /api/v1/tasks/:taskId/comments/:commentId',
  'PATCH /api/v1/tasks/projects/:projectId/boards/:boardId',
  'PATCH /api/v1/tasks/projects/:projectId/boards/:boardId/columns/:columnId',
  'POST /api/auth/tenant-handoff',
  'POST /api/auth/uoa/team',
  'POST /api/v1/identity/presence/heartbeat',
  'POST /api/v1/identity/push-surfaces/heartbeat',
  'POST /api/v1/knowledge/annotations/:annotationId/reactions',
  'POST /api/v1/knowledge/annotations/:annotationId/reopen',
  'POST /api/v1/knowledge/annotations/:annotationId/replies',
  'POST /api/v1/knowledge/annotations/:annotationId/resolve',
  'POST /api/v1/knowledge/pages/:pageId/comments',
  'POST /api/v1/knowledge/pages/:pageId/notes',
  'POST /api/v1/knowledge/pages/:pageId/presence',
  'POST /api/v1/knowledge/projects/:projectId/documents',
  'POST /api/v1/knowledge/spaces',
  'POST /api/v1/knowledge/spaces/:spaceId/pages',
  'POST /api/v1/messaging/channels',
  'POST /api/v1/messaging/channels/:channelId/join',
  'POST /api/v1/messaging/channels/unread/read',
  'POST /api/v1/messaging/push/web/logout',
  'POST /api/v1/messaging/push/web/subscribe',
  'POST /api/v1/messaging/push/web/unsubscribe',
  'POST /api/v1/messaging/threads/:threadId/messages',
  'POST /api/v1/messaging/threads/:threadId/messages/:messageId/reactions',
  'POST /api/v1/messaging/threads/:threadId/read',
  'POST /api/v1/tasks',
  'POST /api/v1/tasks/:taskId/assign',
  'POST /api/v1/tasks/:taskId/attachments',
  'POST /api/v1/tasks/:taskId/comments',
  'POST /api/v1/tasks/:taskId/iteration',
  'POST /api/v1/tasks/:taskId/move',
  'POST /api/v1/tasks/:taskId/priority',
  'POST /api/v1/tasks/:taskId/transition',
  'POST /api/v1/tasks/archive-done',
  'POST /api/v1/tasks/projects/:projectId/boards',
  'POST /api/v1/tasks/projects/:projectId/boards/:boardId/columns',
  'POST /api/v1/tasks/projects/:projectId/boards/:boardId/remove',
  'PUT /api/v1/identity/presence/me',
  'PUT /api/v1/messaging/threads/:threadId/messages/:messageId/follow',
]

const sourceRoot = fileURLToPath(new URL('../src', import.meta.url))

const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  if (entry.isDirectory()) return sourceFiles(path)
  return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [path] : []
})

test('only the committed routes are opened to project guests', () => {
  const opened: string[] = []
  const unplaced: string[] = []
  for (const file of sourceFiles(sourceRoot)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (!/\bguest:\s*true\b/.test(line)) return
      // The flag sits on the registration line, so the route it opens is never in doubt.
      const route = /\bapp\.(get|post|put|patch|delete)\(\s*'([^']+)'/.exec(line)
      if (route) opened.push(`${route[1]!.toUpperCase()} ${route[2]}`)
      else unplaced.push(`${relative(sourceRoot, file)}:${index + 1}`)
    })
  }
  assert.deepEqual(unplaced, [], 'set `guest: true` on the line that registers the route')
  assert.deepEqual(opened.sort(), [...GUEST_ROUTES].sort())
})
