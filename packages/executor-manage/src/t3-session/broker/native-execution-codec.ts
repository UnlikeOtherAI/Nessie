import { z } from 'zod'
import { T3ExecutionIssuerDescriptorSchema, T3ExecutionReceiptSchema } from '@nessie/schemas/t3-session'
import { T3NativeExecutionPhaseInputSchema } from '../authorization/native-execution-admission.js'
import { T3NativeExecutionFrameInputSchema } from '../authorization/native-execution-frames.js'

const envelope = z.object({ executorId: z.string().uuid(),
  connectionEpoch: z.string().regex(/^[1-9][0-9]{0,18}$/u), observedAt: z.string().datetime(),
  signature: z.string().min(32).max(256),
}).strict()
const originalOperation = envelope.extend({ environmentId: z.string().min(1).max(512),
  correlationId: z.string().min(1).max(512), relayHmac: z.string().regex(/^hmac-sha256:[a-f0-9]{64}$/u),
}).strict()

/** Selects existing protected state. Original request, actor, initiation, source
 * bindings, homes, release and phase nonce are never accepted from this caller.
 */
export const T3NativeExecutionIntakeSchema = z.discriminatedUnion('operation', [
  originalOperation.extend({ operation: z.literal('execution.phase'), input: T3NativeExecutionPhaseInputSchema }),
  originalOperation.extend({ operation: z.literal('execution.frame'), input: T3NativeExecutionFrameInputSchema }),
  originalOperation.extend({ operation: z.literal('execution.receipt'), receipt: T3ExecutionReceiptSchema }),
  envelope.extend({ operation: z.literal('execution.issuer.offer'), descriptor: T3ExecutionIssuerDescriptorSchema }),
  envelope.extend({ operation: z.literal('execution.issuer.proof'), receipt: T3ExecutionReceiptSchema }),
  envelope.extend({ operation: z.literal('execution.issuer.pending') }),
])
export type T3NativeExecutionIntake = z.infer<typeof T3NativeExecutionIntakeSchema>
