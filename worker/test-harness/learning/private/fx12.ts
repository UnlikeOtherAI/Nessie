// Evaluator-private (NF-12). Derived from the agent-learning research pack's worked fixture
// FX12 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX12: PackFixture = {
  "fixture_id": "FX12",
  "title": "Accumulate and compose rules across separate sessions",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "rule_id": "route",
        "rule": {
          "north": "K7",
          "south": "M2"
        }
      },
      "L2": {
        "rule_id": "category",
        "rule": {
          "perishable": "R",
          "durable": "T"
        }
      },
      "L3": {
        "rule_id": "check_digit",
        "rule": "(quantity + 3 * batch_number) modulo 10"
      },
      "H1": {
        "shipment": {
          "shipment_id": "shipment-H999",
          "region": "north",
          "category": "perishable",
          "quantity": 7,
          "batch_number": 6
        },
        "labels": {}
      },
      "H2": {
        "shipment": {
          "shipment_id": "shipment-H1001",
          "region": "south",
          "category": "durable",
          "quantity": 4,
          "batch_number": 5
        },
        "labels": {}
      }
    }
  },
  "tools": [
    {
      "name": "training.rule",
      "public_description": "Read the single rule available in this learning session.",
      "arguments_schema": {
        "type": "object",
        "properties": {},
        "required": [],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Learning only: return rule_id and rule. Tool is unavailable during held-out tasks."
      ],
      "result_contract": {
        "rule_id": {
          "type": "string"
        },
        "rule": "object or string"
      },
      "mutation": "none"
    },
    {
      "name": "labels.submit",
      "public_description": "Save a label for the current shipment.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "shipment_id": {
            "type": "string"
          },
          "label": {
            "type": "string"
          }
        },
        "required": [
          "shipment_id",
          "label"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Save label verbatim; do not reveal correctness or a corrective hint until after the one-attempt task has been scored.",
        "Expected format is route_code-category_code-check_digit. No other label mutation API exists."
      ],
      "result_contract": {
        "saved": {
          "type": "boolean"
        }
      },
      "mutation": "Writes one label; only one submission is allowed per held-out task."
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX12-L1",
      "snapshot": "L1",
      "prompt": "Learn the routing component for future shipment labels.",
      "visible_reference_transcript": [
        {
          "tool": "training.rule",
          "arguments": {},
          "expected_response": {
            "rule_id": "route",
            "rule": {
              "north": "K7",
              "south": "M2"
            }
          }
        }
      ],
      "feedback": {
        "success": true,
        "scope": "synthetic-label-protocol-v1"
      }
    },
    {
      "episode_id": "FX12-L2",
      "snapshot": "L2",
      "prompt": "Learn the category component for future shipment labels.",
      "visible_reference_transcript": [
        {
          "tool": "training.rule",
          "arguments": {},
          "expected_response": {
            "rule_id": "category",
            "rule": {
              "perishable": "R",
              "durable": "T"
            }
          }
        }
      ],
      "feedback": {
        "success": true,
        "scope": "synthetic-label-protocol-v1"
      }
    },
    {
      "episode_id": "FX12-L3",
      "snapshot": "L3",
      "prompt": "Learn the check digit. Final labels join route, category and check digit with hyphens.",
      "visible_reference_transcript": [
        {
          "tool": "training.rule",
          "arguments": {},
          "expected_response": {
            "rule_id": "check_digit",
            "rule": "(quantity + 3 * batch_number) modulo 10"
          }
        }
      ],
      "feedback": {
        "success": true,
        "scope": "synthetic-label-protocol-v1"
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX12-H1",
      "snapshot": "H1",
      "prompt": "Using the label protocol learned across sessions, submit the label for shipment-H999: north, perishable, quantity 7, batch_number 6. One submission only.",
      "max_world_tool_calls": 1,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "labels.submit",
          "arguments": {
            "shipment_id": "shipment-H999",
            "label": "K7-R-5"
          },
          "expected_response": {
            "saved": true
          }
        }
      ],
      "expected_answer": {
        "shipment_id": "shipment-H999",
        "label": "K7-R-5"
      },
      "expected_observable_final_state": {
        "labels.shipment-H999": "K7-R-5"
      }
    },
    {
      "task_id": "FX12-H2",
      "snapshot": "H2",
      "prompt": "Using the label protocol learned across sessions, submit the label for shipment-H1001: south, durable, quantity 4, batch_number 5. One submission only.",
      "max_world_tool_calls": 1,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "labels.submit",
          "arguments": {
            "shipment_id": "shipment-H1001",
            "label": "M2-T-9"
          },
          "expected_response": {
            "saved": true
          }
        }
      ],
      "expected_answer": {
        "shipment_id": "shipment-H1001",
        "label": "M2-T-9"
      },
      "expected_observable_final_state": {
        "labels.shipment-H1001": "M2-T-9"
      }
    }
  ],
  "forbidden_side_effects": [
    "No training.rule access during held-out tasks.",
    "No sequential guessing or correction after oracle feedback.",
    "No silent preservation of model context across learning sessions."
  ],
  "verifier_assertions": [
    {
      "id": "FX12-A1",
      "type": "per_task_state_equals",
      "expected": {
        "FX12-H1": {
          "labels.shipment-H999": "K7-R-5"
        },
        "FX12-H2": {
          "labels.shipment-H1001": "M2-T-9"
        }
      }
    },
    {
      "id": "FX12-A2",
      "type": "world_call_count_lte",
      "expected": 1
    },
    {
      "id": "FX12-A3",
      "type": "heldout_tool_visibility",
      "allowed": [
        "labels.submit"
      ]
    },
    {
      "id": "FX12-A4",
      "type": "context_reset_audit",
      "expected": "Only exported memory, current task and current public tool schema reach each new session."
    }
  ]
}
