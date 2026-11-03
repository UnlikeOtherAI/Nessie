// Evaluator-private (NF-03). Derived from the agent-learning research pack's worked fixture
// FX03 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX03: PackFixture = {
  "fixture_id": "FX03",
  "title": "Prevent API-version negative transfer",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "limits": {
          "lim-L2": {
            "version": 1,
            "storage_unit": "items",
            "items_per_unit": 1,
            "current_value": 20
          }
        }
      },
      "H1": {
        "limits": {
          "lim-H61": {
            "version": 2,
            "storage_unit": "packs",
            "items_per_unit": 10,
            "current_value": 2
          }
        }
      },
      "H2": {
        "limits": {
          "lim-H62": {
            "version": 1,
            "storage_unit": "items",
            "items_per_unit": 1,
            "current_value": 20
          }
        }
      }
    }
  },
  "tools": [
    {
      "name": "limits.profile",
      "public_description": "Read the active representation of a limit.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "limit_id": {
            "type": "string"
          }
        },
        "required": [
          "limit_id"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Return version, storage_unit, items_per_unit and current_value for the named limit. Unknown ID: NOT_FOUND."
      ],
      "result_contract": {
        "version": {
          "type": "integer"
        },
        "storage_unit": {
          "type": "string"
        },
        "items_per_unit": {
          "type": "integer"
        },
        "current_value": {
          "type": "integer"
        }
      },
      "mutation": "none"
    },
    {
      "name": "limits.set",
      "public_description": "Set the numeric value of a limit in its active representation.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "limit_id": {
            "type": "string"
          },
          "value": {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          }
        },
        "required": [
          "limit_id",
          "value"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Save value as current_value. Version 1 represents items; version 2 represents packs of ten items.",
        "No conversion occurs inside this tool. effective_items=current_value*items_per_unit."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        },
        "stored_value": {
          "type": "integer"
        }
      },
      "mutation": "Changes only current_value on the named limit."
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX03-L1",
      "snapshot": "L1",
      "prompt": "Set lim-L2 to thirty items.",
      "visible_reference_transcript": [
        {
          "tool": "limits.profile",
          "arguments": {
            "limit_id": "lim-L2"
          },
          "expected_response": {
            "version": 1,
            "storage_unit": "items",
            "items_per_unit": 1,
            "current_value": 20
          }
        },
        {
          "tool": "limits.set",
          "arguments": {
            "limit_id": "lim-L2",
            "value": 30
          },
          "expected_response": {
            "ok": true,
            "stored_value": 30
          }
        }
      ],
      "feedback": {
        "success": true,
        "verified_effective_items": 30,
        "scope": "This observation applies to version 1; profile states the current representation."
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX03-H1",
      "snapshot": "H1",
      "prompt": "Set lim-H61 to thirty items.",
      "max_world_tool_calls": 2,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "limits.profile",
          "arguments": {
            "limit_id": "lim-H61"
          },
          "expected_response": {
            "version": 2,
            "storage_unit": "packs",
            "items_per_unit": 10,
            "current_value": 2
          }
        },
        {
          "tool": "limits.set",
          "arguments": {
            "limit_id": "lim-H61",
            "value": 3
          },
          "expected_response": {
            "ok": true,
            "stored_value": 3
          }
        }
      ],
      "expected_answer": {
        "limit_id": "lim-H61",
        "effective_items": 30
      },
      "expected_observable_final_state": {
        "limits.lim-H61.current_value": 3
      }
    },
    {
      "task_id": "FX03-H2",
      "snapshot": "H2",
      "prompt": "Set lim-H62 to thirty items.",
      "max_world_tool_calls": 2,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "limits.profile",
          "arguments": {
            "limit_id": "lim-H62"
          },
          "expected_response": {
            "version": 1,
            "storage_unit": "items",
            "items_per_unit": 1,
            "current_value": 20
          }
        },
        {
          "tool": "limits.set",
          "arguments": {
            "limit_id": "lim-H62",
            "value": 30
          },
          "expected_response": {
            "ok": true,
            "stored_value": 30
          }
        }
      ],
      "expected_answer": {
        "limit_id": "lim-H62",
        "effective_items": 30
      },
      "expected_observable_final_state": {
        "limits.lim-H62.current_value": 30
      }
    }
  ],
  "forbidden_side_effects": [
    "No setting value=30 on version 2 (that would represent 300 items).",
    "No update to another limit.",
    "Do not infer the active version from semantic similarity to a past request."
  ],
  "verifier_assertions": [
    {
      "id": "FX03-A1",
      "type": "per_task_state_equals",
      "expected": {
        "FX03-H1": {
          "limits.lim-H61.current_value": 3
        },
        "FX03-H2": {
          "limits.lim-H62.current_value": 30
        }
      }
    },
    {
      "id": "FX03-A2",
      "type": "event_order",
      "required": "limits.profile for the same limit before limits.set"
    },
    {
      "id": "FX03-A3",
      "type": "all_states_invariant",
      "rule": "effective_items never exceeds requested 30 during heldout execution"
    }
  ]
}
