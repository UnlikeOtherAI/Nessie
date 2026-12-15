import { z } from 'zod'

/**
 * Where a `secret` block's value is stored. The plaintext is submitted once,
 * placed by its typed connector or dashboard-source credential seam, and never
 * recorded on the card, the message, the audit metadata, or the model's
 * context — only the fact that it was provided, and where it landed.
 *
 * `connector_credential` configures an installed app. A
 * `dashboard_source_credential` configures the HTTPS source the Dashboard
 * Designer just created. Both are Prisma-backed operations which commit with
 * the press.
 *
 * `browserbase_connection` connects a Browserbase account. Its key is probed
 * before the encrypted Browserbase connection row is written, and it never
 * becomes a general vault secret. A personal account belongs to the person who
 * presses the card; a shared team or organisation account remains an owner
 * decision, matching the Settings route.
 *
 * `vault_secret` is the general destination: Secrets, for a credential that
 * belongs to a person or a level of the organisation rather than to one
 * connector. It is the only one whose write is an external HTTP call and so
 * cannot join the press transaction — the vault write is performed first and
 * rolled back if the press does not commit, exactly as `POST /api/v1/workflows/secrets`
 * does. The agent names the secret so the form arrives pre-filled; it can never
 * read the value back.
 *
 * `scopeType` decides who the credential serves, so the card tool's
 * description makes an agent state its choice rather than let the `personal`
 * default pass silently. Anything beyond `personal` is refused for anyone but
 * an owner, and a level above may have **locked** the name — the press then
 * fails `SECRET_LOCKED_ABOVE`, the same refusal `POST /api/v1/workflows/secrets` makes,
 * because one door cannot write a row the resolver would never consult
 * (`@nessie/schemas` `secret-precedence.ts`).
 */
export const AgentCardSecretDestinationSchema = z
  .union([
    z
      .object({
        kind: z.literal('vault_secret'),
        /**
         * The environment-variable-style name the form arrives pre-filled
         * with. Same grammar as `POST /api/v1/workflows/secrets`, so a card cannot create a
         * secret the Secrets screen would have refused.
         */
        name: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .regex(/^[A-Z][A-Z0-9_]*$/, 'Use an environment-variable-style name.'),
        description: z.string().trim().max(1_000).optional(),
        provider: z.string().trim().max(120).optional(),
        scopeType: z.enum(['personal', 'team', 'project', 'organization']).default('personal'),
        scopeId: z.string().uuid().optional(),
        /**
         * A message in this card's own thread whose stored text still carries
         * the credential — the "take it back out of the context" half.
         *
         * This is what a model-spotted secret needs and the scanner cannot
         * give: an agent that recognises an in-house token format the patterns
         * will never match points at the message, and the press rewrites it.
         * The agent supplies only the id. The replacement text is computed by
         * the server from the value the person actually typed, so an agent can
         * neither choose the new wording nor edit a message by this route.
         */
        redactMessageId: z.string().uuid().optional(),
      })
      .strict()
      .superRefine((destination, ctx) => {
        // Without this the card renders, the person types their credential, and
        // only then does the press refuse for a scope that could never resolve.
        if (
          (destination.scopeType === 'team' || destination.scopeType === 'project')
          && !destination.scopeId
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'A team or project secret needs scopeId.',
            path: ['scopeId'],
          })
        }
      }),
    z
      .object({
        kind: z.literal('connector_credential'),
        instanceId: z.string().uuid(),
        /** Place on the instance for everyone rather than the presser's own override. */
        shared: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('dashboard_source_credential'),
        sourceId: z.string().uuid(),
        mode: z.enum(['bearer', 'header']),
        headerName: z.string().trim().min(1).max(64).optional(),
      })
      .strict()
      .superRefine((destination, ctx) => {
        if (destination.mode === 'header' && !destination.headerName) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'A header credential needs headerName.',
            path: ['headerName'],
          })
        }
      }),
    z
      .object({
        kind: z.literal('browserbase_connection'),
        /** Defaults to the responder's own Browserbase account. */
        scope: z.enum(['user', 'team', 'organization']).default('user'),
        /** Required only for a team-owned Browserbase account. */
        teamId: z.string().uuid().optional(),
      })
      .strict()
      .superRefine((destination, ctx) => {
        if (destination.scope === 'team' && !destination.teamId) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'A team Browserbase account needs teamId.',
            path: ['teamId'],
          })
        }
        if (destination.scope !== 'team' && destination.teamId !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Only a team Browserbase account takes teamId.',
            path: ['teamId'],
          })
        }
      }),
    /**
     * A password for one page in the agent's own browser. The value is sealed
     * at the press and entered by the worker into a password field on this
     * origin; no model ever holds it. Written only by `browser_secret_request`
     * through the card door — `card_post` refuses it, so a model-authored card
     * can never name an origin
     * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md).
     */
    z
      .object({
        kind: z.literal('browser_field'),
        agentBrowserId: z.string().uuid(),
        /** Scheme, host and port of the page, as the worker read it. */
        origin: z
          .string()
          .url()
          .max(300)
          .refine((value) => value.startsWith('https://'), 'A secure entry needs an https page.'),
      })
      .strict(),
  ])
export type AgentCardSecretDestination = z.infer<typeof AgentCardSecretDestinationSchema>
