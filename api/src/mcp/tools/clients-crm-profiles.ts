import { CrmProfileAdvanceSchema, CrmProfileInstallSchema, CrmProfileMappingWriteSchema,
  CrmProfileReviewSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { McpToolDefinition } from '../tool-context.js'
import { withCrm } from './clients-crm-access.js'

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
      + 'Inspect its proposed schema changes, revisions and proposalHash before requesting an explicit installation. '
      + 'Ordinary people access needs no profile installation.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.profiles.review(context.actorContext, scope, CrmProfileReviewSchema.parse(input.review ?? {}).mapping)),
  },
  {
    name: 'nessie_clients_crm_profile_install', title: 'Install a reviewed CRM profile', effect: 'write',
    inputSchema: { installation: CrmProfileInstallSchema },
    description: 'Deliberately install the exact advanced profile proposalHash and authority/schema revisions reviewed. '
      + 'Requires explicit confirmed:true and canonical CRM administrator authority. Never install a whole profile '
      + 'merely to save one photo. A native approval/confirmation remains pending.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.profiles.install(context.actorContext, scope, CrmProfileInstallSchema.parse(input.installation))),
  },
  {
    name: 'nessie_clients_crm_profile_mapping_update', title: 'Save a reviewed CRM profile mapping', effect: 'write',
    inputSchema: { mapping: CrmProfileMappingWriteSchema },
    description: 'Save an explicitly confirmed advanced profile mapping with live authority/schema revisions. '
      + 'The canonical admin and model checks remain. This copies no CRM or UOA profile values.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.profiles.mapping(context.actorContext, scope, CrmProfileMappingWriteSchema.parse(input.mapping))),
  },
  {
    name: 'nessie_clients_crm_profile_advance', title: 'Continue safe CRM profile installation steps', effect: 'write',
    inputSchema: { advance: CrmProfileAdvanceSchema.extend({ acceptContinuation: z.literal(false).optional() }) },
    description: 'Advance already reviewed setup through canonical safe steps, preserving its setupId and history. '
      + 'Native confirmations and approvals cannot be accepted by this tool; report the pending state to the person.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.profiles.advance(context.actorContext, scope, CrmProfileAdvanceSchema.extend({
        acceptContinuation: z.literal(false).optional(),
      }).parse(input.advance))),
  },
]
