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

const pageIdInput = { pageId: z.string().uuid().describe('A document id from nessie_doc_list.') }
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

export const documentSharingTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_public_link_get', title: 'Read document sharing', effect: 'read',
    description: 'Read a document’s sharing state, existing public URL and whether the person can manage sharing. '
      + 'Create a link in the document’s Share dialog.',
    inputSchema: pageIdInput,
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const person = await sharingPerson(context)
      if ('code' in person) return refusalResult(person)
      const result = await readDocumentSharing(context.prisma, person, pageIdInput.pageId.parse(input.pageId))
      return 'code' in result ? refusalResult(result) : result
    },
  },
  {
    name: 'nessie_doc_public_link_revoke', title: 'Stop sharing a document by link', effect: 'delete',
    description: 'Revoke a document’s public URL so it no longer opens. Use a document id from nessie_doc_list '
      + 'or nessie_doc_public_link_list.',
    inputSchema: pageIdInput,
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
      const person = await sharingPerson(context)
      if ('code' in person) return refusalResult(person)
      const result = await stopDocumentSharing(context.prisma, person, pageIdInput.pageId.parse(input.pageId),
        rosterDeps(context), context.auditRequest)
      return 'code' in result ? refusalResult(result) : result
    },
  },
  {
    name: 'nessie_doc_public_link_list', title: 'List documents shared by link', effect: 'read',
    description: 'List the selected team’s unrevoked document links and whether they open, omitting the URLs. '
      + 'Requires organisation owner or admin access.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'documents_read')
      const person = documentSharingPerson(context.actorContext)
      if ('code' in person) return refusalResult(person)
      const result = await listDocumentSharing(context.prisma, person, rosterDeps(context))
      return 'code' in result ? refusalResult(result) : result
    },
  },
  {
    name: 'nessie_doc_public_links_policy_get', title: 'Read document sharing policy', effect: 'read',
    description: 'Read whether document sharing is allowed for the organisation or selected team and where it is locked. '
      + 'Requires organisation owner or admin access.',
    inputSchema: { scope: settingScope },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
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
    name: 'nessie_doc_public_links_policy_set', title: 'Change document sharing policy', effect: 'write',
    description: 'Set document sharing to allowed, off, or inherited and choose whether to lock it at that level. '
      + 'Read nessie_doc_public_links_policy_get first. Turning sharing back on can restore unrevoked links.',
    inputSchema: { scope: settingScope, value: settingValue, locked },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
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
