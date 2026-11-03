// LOCAL COPY of deep.agent d1's `fixture-schema.ts`; delete at the pin bump.
import { z } from 'zod'

import type { PackFixture } from './types.js'

const Json = z.record(z.string(), z.unknown())

const ArgumentSchema = z.object({
  type: z.literal('object'),
  properties: z.record(z.string(), Json),
  required: z.array(z.string()),
  additionalProperties: z.literal(false),
})

const Call = z.object({ tool: z.string().min(1), arguments: Json, expected_response: Json.optional() })

const Tool = z.object({
  name: z.string().min(1),
  public_description: z.string().min(1),
  arguments_schema: ArgumentSchema,
  deterministic_rules_private: z.array(z.string()).optional(),
  result_contract: z.unknown().optional(),
  mutation: z.string().optional(),
})

const Episode = z.object({
  episode_id: z.string().min(1),
  snapshot: z.string().min(1),
  prompt: z.string().min(1),
  visible_reference_transcript: z.array(Call),
  feedback: Json,
})

const HeldOut = z.object({
  task_id: z.string().min(1),
  snapshot: z.string().min(1),
  prompt: z.string().min(1),
  max_world_tool_calls: z.number().int().nonnegative(),
  max_model_generated_tokens: z.number().int().positive(),
  max_injected_memory_tokens: z.number().int().nonnegative(),
  private_reference_successful_calls: z.array(Call),
  expected_answer: Json,
  expected_observable_final_state: Json,
})

const Assertion = z.object({ id: z.string().min(1), type: z.string().min(1) }).passthrough()

export const PackFixtureSchema = z.object({
  fixture_id: z.string().regex(/^FX\d{2}$/),
  title: z.string().min(1),
  initial_sandbox_world: z.object({ phase_snapshots: z.record(z.string(), Json) }),
  tools: z.array(Tool),
  allowed_learning_episodes: z.array(Episode),
  heldout_tasks: z.array(HeldOut).min(1),
  forbidden_side_effects: z.array(z.string()),
  verifier_assertions: z.array(Assertion).min(1),
  private_memory_injection: Json.optional(),
}).superRefine((fixture, ctx) => {
  const snapshots = new Set(Object.keys(fixture.initial_sandbox_world.phase_snapshots))
  for (const item of [...fixture.allowed_learning_episodes, ...fixture.heldout_tasks]) {
    if (!snapshots.has(item.snapshot)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unknown snapshot ${item.snapshot}` })
    }
  }
})

/** Validate a fixture before any world is built from it. */
export const parsePackFixture = (value: unknown): PackFixture => PackFixtureSchema.parse(value) as PackFixture
