import {
  CrmProfileAdvanceSchema, CrmProfileInstallSchema, CrmProfileMappingWriteSchema,
  CrmProfileReviewSchema, decodeCrmRevisionFields, presentCrmProfileProposal,
} from '@nessie/schemas'
import { z } from 'zod'
import type { McpToolDefinition } from '../tool-context.js'
import { withCrm } from './clients-crm-access.js'

const ProfileWriteAction = z.enum(['install', 'mapping_update', 'advance'])

/** Advanced, deliberate machine-only schema setup. Ordinary people never need this to read or create people. */
export const clientsCrmProfileTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_crm_profile_status_get', title: 'Read CRM profile setup progress', effect: 'read',
    inputSchema: {}, description: 'Read the selected team’s existing profile setup state. '
      + 'This does not start, reset or advance an installation.',
    run: context => withCrm(context, 'clients_read', (crm, scope) =>
      crm.profiles.status(context.actorContext, scope)),
  },
  {
    name: 'nessie_clients_crm_profile_review', title: 'Review a CRM profile proposal', effect: 'read',
    inputSchema: { review: CrmProfileReviewSchema.optional() },
    description: 'Prepare an advanced profile proposal from the live native catalogue or supplied mapping. '
      + 'Inspect its proposed schema changes, revisions and proposalHash before requesting an explicit installation.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.profiles.review(context.actorContext, scope, CrmProfileReviewSchema.parse(input.review ?? {}).mapping)
        .then(presentCrmProfileProposal)),
  },
  {
    name: 'nessie_clients_crm_profile_write', title: 'Install, update mapping or advance a CRM profile', effect: 'write',
    inputSchema: {
      action: ProfileWriteAction,
      installation: CrmProfileInstallSchema.optional(),
      mapping: CrmProfileMappingWriteSchema.optional(),
      advance: CrmProfileAdvanceSchema.optional(),
    },
    description: 'Apply an explicitly confirmed CRM profile setup step (`action`: install with `installation`, '
      + 'mapping_update with `mapping`, or advance with `advance`). Canonical admin and revision checks remain.',
    run: (context, input) => withCrm<unknown>(context, 'clients_write', (crm, scope) => {
      const action = ProfileWriteAction.parse(input.action)
      if (action === 'install') {
        return crm.profiles.install(context.actorContext, scope,
          decodeCrmRevisionFields(CrmProfileInstallSchema.parse(input.installation)))
      }
      if (action === 'mapping_update') {
        return crm.profiles.mapping(context.actorContext, scope,
          decodeCrmRevisionFields(CrmProfileMappingWriteSchema.parse(input.mapping)))
      }
      return crm.profiles.advance(context.actorContext, scope, CrmProfileAdvanceSchema.parse(input.advance))
    }),
  },
]
