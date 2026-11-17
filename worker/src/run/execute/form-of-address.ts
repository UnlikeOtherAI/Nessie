import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readFormOfAddress } from '@nessie/team-admin'

/**
 * What the person a run works for asked agents to call them
 * (`person.formOfAddress`, docs/standards/person-settings.md). The person is
 * the human whose authority the run carries; a run acting for no person has
 * none. Their own personal row in the run's organisation, read once when the
 * run is set up.
 */
export const loadFormOfAddress = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  input: { actorContext: AuthorizedActionContext; organizationId: string },
): Promise<string | null> => {
  const { actor } = input.actorContext
  if (actor.actorType !== 'user') return null
  return readFormOfAddress(prisma, { organizationId: input.organizationId, userId: actor.actorId })
}

/**
 * The one sentence that carries it to the model. The text is the person's own
 * words, quoted as written; code never reads meaning into it.
 */
export const formOfAddressInstruction = (formOfAddress: string | null | undefined): string | null =>
  formOfAddress
    ? `The person you are working for asked to be called ${JSON.stringify(formOfAddress)}. `
      + 'Call them that when you address them or speak of them.'
    : null
