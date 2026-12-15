import { z } from 'zod'

/**
 * The one scoped-setting key that permits the owner-host-only local inference
 * lane. This contract is browser-safe because both the control and the server
 * must address exactly the same stored policy decision.
 */
export const LOCAL_INFERENCE_ENABLED_SETTING_KEY = 'inference.localAgents.enabled'

/**
 * Whose computer may run an agent's local lane. A person-owned agent's owner;
 * on a built-in — one shared row — the person whose private choice the binding
 * records (`scopeUserId`). Null means nobody may, and every check fails closed.
 */
export const localInferenceOwnerUserId = (
  agent: { ownerUserId?: string | null; systemManaged?: boolean | null },
  scopeUserId: string | null | undefined,
): string | null => (agent.systemManaged ? scopeUserId || null : agent.ownerUserId ?? null)

/** The setting never coerces a string or a number into an authorization. */
export const LocalInferenceEnabledSettingValueSchema = z.boolean()
