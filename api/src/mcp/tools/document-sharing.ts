import { prepareActorHumanAuthority } from '@nessie/runtime'
import { DOCUMENT_PUBLIC_LINKS_SETTING_KEY, DocumentPublicLinksSettingSchema } from '@nessie/schemas'
import { z } from 'zod'

import {
  documentSharingPerson, listDocumentSharing, readDocumentSharing, stopDocumentSharing,
  type SharingPerson, type SharingRefusal,
} from '../../services/document-public-link-management.js'
import {
  documentSharingSettingRefusal, readScopedSettingViews, writeScopedSettingView,
} from '../../services/scoped-setting-management.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const pageIdSchema = z.string().uuid().describe('A document id from nessie_doc_list.')
const settingScope = z.enum(['organization', 'team']).describe('The organisation or the selected team.')
const settingValue = DocumentPublicLinksSettingSchema.nullable().describe('Use allowed, off, or null to inherit.')
const locked = z.boolean().describe('Lock the value at this level.')

type McpSharingRefusal = Pick<SharingRefusal, 'code' | 'error'>
const refusalResult = ({ code, error }: McpSharingRefusal) => ({ code, error })
const rosterDeps = (context: McpToolContext) => ({ assuranceResolver: context.uoaAssuranceResolver })

const sharingPerson = async (context: McpToolContext): Promise<SharingPerson | McpSharingRefusal> => {
  const person = documentSharingPerson(context.actorContext)
  if ('code' in person || !context.humanAuthority || !person.actorContext.actionContext.uoaIdentity) return person
  const prepared = await prepareActorHumanAuthority(context.humanAuthority, person.actorContext)
  if (prepared.actorContext) return { ...person, actorContext: prepared.actorContext }
  return prepared.decision.status === 'unavailable'
    ? { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Your team access could not be verified. Please retry.' }
    : { code: 'NOT_A_MEMBER', error: 'Your access to this team is not active.' }
}

const settingTarget = (context: McpToolContext, scope: z.infer<typeof settingScope>) => ({
  organizationId: context.actorContext.tenant.organizationId,
  teamId: scope === 'team' ? context.actorContext.tenant.teamId ?? null : null,
})

const SharingReadMode = z.enum(['link', 'list', 'policy'])
const SharingWriteAction = z.enum(['revoke', 'policy_set'])

export const documentSharingTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_sharing_get', title: 'Read document sharing or policy', effect: 'read',
    description: 'Read public link sharing: mode `link` (with `pageId`) reads one document’s sharing state and URL; '
      + 'mode `list` lists unrevoked links in the selected team (org owner/admin); '
      + 'mode `policy` (with `scope`) reads whether public links are allowed and locked (org owner/admin). '
      + 'Create a link in the document’s Share dialog.',
    inputSchema: {
      mode: SharingReadMode,
      pageId: pageIdSchema.optional(),
      scope: settingScope.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const mode = SharingReadMode.parse(input.mode)
      if (mode === 'link') {
        const person = await sharingPerson(context)
        if ('code' in person) return refusalResult(person)
        const result = await readDocumentSharing(context.prisma, person, pageIdSchema.parse(input.pageId))
        return 'code' in result ? refusalResult(result) : result
      }
      if (mode === 'list') {
        const person = documentSharingPerson(context.actorContext)
        if ('code' in person) return refusalResult(person)
        const result = await listDocumentSharing(context.prisma, person, rosterDeps(context))
        return 'code' in result ? refusalResult(result) : result
      }
      const scope = settingScope.parse(input.scope)
      const target = settingTarget(context, scope)
      const refusal = await documentSharingSettingRefusal(
        context.prisma, context.actorContext, rosterDeps(context), scope, target.teamId)
      if (refusal) return refusalResult(refusal)
      return readScopedSettingViews(
        context.prisma, { ...target, userId: null }, [DOCUMENT_PUBLIC_LINKS_SETTING_KEY], scope,
      )
    },
  },
  {
    name: 'nessie_doc_sharing_set', title: 'Revoke a public link or set sharing policy', effect: 'write',
    effectForInput: ({ action }) => action === 'revoke' ? 'delete' : 'write',
    description: 'Change document public-link sharing: action `revoke` (with `pageId`, uses the delete runner) stops a '
      + 'document’s public URL; action `policy_set` (with `scope`, `value`, `locked`, uses the write runner) sets '
      + 'organisation or team sharing policy. Read nessie_doc_sharing_get first.',
    inputSchema: {
      action: SharingWriteAction,
      pageId: pageIdSchema.optional(),
      scope: settingScope.optional(),
      value: settingValue.optional(),
      locked: locked.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
      const action = SharingWriteAction.parse(input.action)
      if (action === 'revoke') {
        const person = await sharingPerson(context)
        if ('code' in person) return refusalResult(person)
        const result = await stopDocumentSharing(context.prisma, person, pageIdSchema.parse(input.pageId),
          rosterDeps(context), context.auditRequest)
        return 'code' in result ? refusalResult(result) : result
      }
      const scope = settingScope.parse(input.scope)
      const target = settingTarget(context, scope)
      const refusal = await documentSharingSettingRefusal(
        context.prisma, context.actorContext, rosterDeps(context), scope, target.teamId)
      if (refusal) return refusalResult(refusal)
      const result = await writeScopedSettingView(context.prisma, context.actorContext, {
        ...target, key: DOCUMENT_PUBLIC_LINKS_SETTING_KEY, scope, updatedByUserId: context.actorContext.actor.actorId,
        value: settingValue.parse(input.value), locked: locked.parse(input.locked),
      })
      return 'code' in result ? refusalResult(result) : result
    },
  },
]
