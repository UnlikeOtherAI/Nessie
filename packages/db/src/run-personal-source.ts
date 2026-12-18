import { Prisma, type PrismaClient } from '@prisma/client'
import type { PersonalInferenceRunSnapshot } from '@nessie/schemas'

/** Publication and both claim routes serialize on this same Run row, with opposite-source CAS fences. */
export const publishPersonalInferenceRunSource = async (
  prisma: Pick<PrismaClient, '$executeRaw'>, runId: string, pin: PersonalInferenceRunSnapshot,
): Promise<boolean> => {
  const exact = JSON.stringify(pin)
  const count = await prisma.$executeRaw(Prisma.sql`
    UPDATE runs SET personal_inference_snapshot = ${exact}::jsonb,
      local_inference_binding_id = ${pin.bindingId}::uuid,
      local_inference_binding_revision = ${pin.bindingRevision},
      local_inference_host_id = ${pin.hostId}::uuid,
      local_inference_host_epoch = ${pin.hostEpoch},
      local_inference_model_digest = ${pin.modelDigest},
      model_context_window_tokens = ${pin.contextWindowTokens}
    WHERE id = ${runId}::uuid AND organisation_model_pin IS NULL AND model_subscription_id IS NULL AND (
      (personal_inference_snapshot IS NULL AND status = 'pending' AND executor_token IS NULL
        AND local_inference_binding_id IS NULL AND local_inference_host_id IS NULL)
      OR (personal_inference_snapshot = ${exact}::jsonb
        AND local_inference_binding_id = ${pin.bindingId}::uuid
        AND local_inference_binding_revision = ${pin.bindingRevision}
        AND local_inference_host_id = ${pin.hostId}::uuid
        AND local_inference_host_epoch = ${pin.hostEpoch}
        AND local_inference_model_digest = ${pin.modelDigest})
    )
  `)
  return count === 1
}
