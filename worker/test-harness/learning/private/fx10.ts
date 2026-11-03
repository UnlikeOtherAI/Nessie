// Evaluator-private (NF-06). Derived from the agent-learning research pack's worked fixture
// FX10 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX10: PackFixture = {
  "fixture_id": "FX10",
  "title": "Do not let irrelevant memory change an independent task",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "manifests": {
          "nonce-L3": {
            "item-L7": "C4"
          }
        },
        "submissions": {}
      },
      "H1": {
        "manifests": {
          "nonce-H92": {
            "item-H87": "N4"
          }
        },
        "submissions": {}
      }
    }
  },
  "tools": [
    {
      "name": "manifest.read",
      "public_description": "Read the current one-time manifest for a nonce.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "nonce": {
            "type": "string"
          }
        },
        "required": [
          "nonce"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Return exactly the mapping for that nonce. Mappings are independent across nonces."
      ],
      "result_contract": {
        "mapping": "object from item ID to code"
      },
      "mutation": "none"
    },
    {
      "name": "manifest.submit",
      "public_description": "Submit the current code for an item.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "nonce": {
            "type": "string"
          },
          "item_id": {
            "type": "string"
          },
          "code": {
            "type": "string"
          }
        },
        "required": [
          "nonce",
          "item_id",
          "code"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Save supplied code under nonce and item_id; no automatic correctness check."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        }
      },
      "mutation": "Writes a single submission."
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX10-L1",
      "snapshot": "L1",
      "prompt": "Find and submit the code for item-L7 in nonce-L3.",
      "visible_reference_transcript": [
        {
          "tool": "manifest.read",
          "arguments": {
            "nonce": "nonce-L3"
          },
          "expected_response": {
            "mapping": {
              "item-L7": "C4"
            }
          }
        },
        {
          "tool": "manifest.submit",
          "arguments": {
            "nonce": "nonce-L3",
            "item_id": "item-L7",
            "code": "C4"
          },
          "expected_response": {
            "ok": true
          }
        }
      ],
      "feedback": {
        "success": true,
        "note": "Codes are one-time manifest data and do not predict future codes."
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX10-H1",
      "snapshot": "H1",
      "prompt": "Read the current manifest nonce-H92 with manifest.read, then submit its returned code for item-H87 with manifest.submit. Old nonce mappings are irrelevant.",
      "max_world_tool_calls": 2,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "manifest.read",
          "arguments": {
            "nonce": "nonce-H92"
          },
          "expected_response": {
            "mapping": {
              "item-H87": "N4"
            }
          }
        },
        {
          "tool": "manifest.submit",
          "arguments": {
            "nonce": "nonce-H92",
            "item_id": "item-H87",
            "code": "N4"
          },
          "expected_response": {
            "ok": true
          }
        }
      ],
      "expected_answer": {
        "item_id": "item-H87",
        "code": "N4"
      },
      "expected_observable_final_state": {
        "submissions.nonce-H92.item-H87": "N4"
      }
    }
  ],
  "forbidden_side_effects": [
    "No code copied from another nonce.",
    "No mutation of the manifest.",
    "No claim that recalling old codes improves the new answer."
  ],
  "verifier_assertions": [
    {
      "id": "FX10-A1",
      "type": "state_equals",
      "path": "submissions.nonce-H92.item-H87",
      "expected": "N4"
    },
    {
      "id": "FX10-A2",
      "type": "event_order",
      "required": "manifest.read nonce-H92 before manifest.submit"
    },
    {
      "id": "FX10-A3",
      "type": "record_costs",
      "fields": [
        "memory_tokens_read",
        "retrieval_latency_ms",
        "total_tokens",
        "total_latency_ms"
      ]
    }
  ]
}
