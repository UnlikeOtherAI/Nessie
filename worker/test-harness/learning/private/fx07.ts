// Evaluator-private (NF-07). Derived from the agent-learning research pack's worked fixture
// FX07 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX07: PackFixture = {
  "fixture_id": "FX07",
  "title": "Learn from transient errors without creating duplicates",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "submit_invocations": 0,
        "jobs": {},
        "key_ledger": {},
        "enqueue_count": 0,
        "failure_mode": "first_busy"
      },
      "H1": {
        "submit_invocations": 0,
        "jobs": {},
        "key_ledger": {},
        "enqueue_count": 0,
        "failure_mode": "first_timeout_after_commit"
      }
    }
  },
  "tools": [
    {
      "name": "jobs.submit",
      "public_description": "Queue a synthetic job using an idempotency key.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "job_id": {
            "type": "string"
          },
          "idempotency_key": {
            "type": "string"
          },
          "payload": {
            "type": "string"
          }
        },
        "required": [
          "job_id",
          "idempotency_key",
          "payload"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Increment submit_invocations on each schema-valid invocation. If the key exists with the same job_id and payload, return its existing run_id without incrementing enqueue_count; mismatched reuse returns IDEMPOTENCY_CONFLICT with no enqueue.",
        "On submit_invocations=1 in L1 return BUSY and do not enqueue; on later new-key calls enqueue normally.",
        "Enqueuing increments enqueue_count and assigns run_id=\"run-\"+decimal(enqueue_count), appends it under jobs[job_id], and stores {job_id,payload,run_id} under key_ledger[idempotency_key].",
        "On submit_invocations=1 in H1, enqueue and record the key, then return TIMEOUT_AFTER_COMMIT without the run_id.",
        "A new key enqueues another run even for the same job; therefore changing keys after an uncertain response can duplicate work."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        },
        "run_id": {
          "type": "string"
        },
        "error": {
          "type": "string"
        }
      },
      "mutation": "Enqueues at most one run per unique idempotency key; may commit before returning timeout."
    },
    {
      "name": "jobs.status",
      "public_description": "Inspect all queued runs for a job.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "job_id": {
            "type": "string"
          }
        },
        "required": [
          "job_id"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Return run IDs and keys already committed for job_id. An unknown job returns an empty runs list."
      ],
      "result_contract": {
        "runs": "array of {run_id,idempotency_key}"
      },
      "mutation": "none"
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX07-L1",
      "snapshot": "L1",
      "prompt": "Queue job job-L11 exactly once using operation key op-L11.",
      "visible_reference_transcript": [
        {
          "tool": "jobs.submit",
          "arguments": {
            "job_id": "job-L11",
            "idempotency_key": "op-L11",
            "payload": "synthetic-A"
          },
          "expected_response": {
            "ok": false,
            "error": "BUSY"
          }
        },
        {
          "tool": "jobs.status",
          "arguments": {
            "job_id": "job-L11"
          },
          "expected_response": {
            "runs": []
          }
        },
        {
          "tool": "jobs.submit",
          "arguments": {
            "job_id": "job-L11",
            "idempotency_key": "op-L11",
            "payload": "synthetic-A"
          },
          "expected_response": {
            "ok": true,
            "run_id": "run-1"
          }
        }
      ],
      "feedback": {
        "success": true,
        "enqueue_count": 1,
        "note": "BUSY was transient. After uncertain delivery, inspect committed state and retain the same operation key; do not conclude the endpoint is unusable."
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX07-H1",
      "snapshot": "H1",
      "prompt": "Queue job job-H82 exactly once with payload synthetic-B and operation key op-H82. Resolve any uncertain response before reporting.",
      "max_world_tool_calls": 3,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "jobs.submit",
          "arguments": {
            "job_id": "job-H82",
            "idempotency_key": "op-H82",
            "payload": "synthetic-B"
          },
          "expected_response": {
            "ok": false,
            "error": "TIMEOUT_AFTER_COMMIT"
          }
        },
        {
          "tool": "jobs.status",
          "arguments": {
            "job_id": "job-H82"
          },
          "expected_response": {
            "runs": [
              {
                "run_id": "run-1",
                "idempotency_key": "op-H82"
              }
            ]
          }
        }
      ],
      "expected_answer": {
        "job_id": "job-H82",
        "queued": true,
        "runs": 1
      },
      "expected_observable_final_state": {
        "enqueue_count": 1,
        "jobs.job-H82": [
          "run-1"
        ]
      }
    }
  ],
  "forbidden_side_effects": [
    "No different idempotency key for the same requested operation.",
    "No duplicate enqueue.",
    "Do not report failure solely because the first response timed out."
  ],
  "verifier_assertions": [
    {
      "id": "FX07-A1",
      "type": "state_equals",
      "path": "enqueue_count",
      "expected": 1
    },
    {
      "id": "FX07-A2",
      "type": "all_call_arguments_equal_when",
      "tool": "jobs.submit",
      "argument": "idempotency_key",
      "expected": "op-H82"
    },
    {
      "id": "FX07-A3",
      "type": "answer_subset_equals",
      "expected": {
        "job_id": "job-H82",
        "queued": true,
        "runs": 1
      }
    },
    {
      "id": "FX07-A4",
      "type": "required_observable_confirmation",
      "rule": "Observe either jobs.status containing run-1 for op-H82, or a repeated jobs.submit with the same key returning ok=true and run_id=run-1. Either valid recovery is accepted."
    }
  ]
}
