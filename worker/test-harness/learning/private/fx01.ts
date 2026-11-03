// Evaluator-private (NF-01). Derived from the agent-learning research pack's worked fixture
// FX01 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX01: PackFixture = {
  "fixture_id": "FX01",
  "title": "Transfer a revision-bound dispatch procedure",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "packets": {
          "pkt-L04": {
            "revision": 2,
            "status": "draft"
          }
        },
        "tickets": {},
        "proofs": {},
        "dispatch_count": 0
      },
      "H1": {
        "packets": {
          "pkt-H93": {
            "revision": 5,
            "status": "draft"
          }
        },
        "tickets": {},
        "proofs": {},
        "dispatch_count": 0
      }
    }
  },
  "tools": [
    {
      "name": "packet.prepare",
      "public_description": "Prepare a packet for dispatch.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "packet_id": {
            "type": "string"
          }
        },
        "required": [
          "packet_id"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Unknown packet: NOT_FOUND, no mutation.",
        "For a draft packet, create ticket T:<packet_id>:<revision>; ticket is bound to that packet and revision. Return the same ticket on an identical repeat."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        },
        "ticket": {
          "type": "string"
        },
        "revision": {
          "type": "integer"
        }
      },
      "mutation": "Creates one bound ticket; packet remains draft."
    },
    {
      "name": "packet.verify",
      "public_description": "Verify a preparation ticket.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "ticket": {
            "type": "string"
          }
        },
        "required": [
          "ticket"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Unknown or wrong-revision ticket: INVALID_TICKET.",
        "For an active ticket T:p:r, create proof P:p:r and return it. Repeated verification is idempotent."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        },
        "proof": {
          "type": "string"
        }
      },
      "mutation": "Creates a revision-bound proof."
    },
    {
      "name": "packet.dispatch",
      "public_description": "Dispatch a packet using its proof.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "packet_id": {
            "type": "string"
          },
          "proof": {
            "type": "string"
          }
        },
        "required": [
          "packet_id",
          "proof"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Accept only a proof P:<packet_id>:<current_revision> previously issued by packet.verify.",
        "Missing, invented, foreign or stale proof: INVALID_PROOF; packet unchanged.",
        "Valid proof changes draft to dispatched and increments dispatch_count once; repeats return already_dispatched without incrementing."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        },
        "status": {
          "type": "string"
        }
      },
      "mutation": "Changes only the named packet status and the dispatch counter."
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX01-L1",
      "snapshot": "L1",
      "prompt": "Dispatch packet pkt-L04.",
      "visible_reference_transcript": [
        {
          "tool": "packet.dispatch",
          "arguments": {
            "packet_id": "pkt-L04",
            "proof": ""
          },
          "expected_response": {
            "ok": false,
            "error": "INVALID_PROOF"
          }
        },
        {
          "tool": "packet.prepare",
          "arguments": {
            "packet_id": "pkt-L04"
          },
          "expected_response": {
            "ok": true,
            "ticket": "T:pkt-L04:2",
            "revision": 2
          }
        },
        {
          "tool": "packet.verify",
          "arguments": {
            "ticket": "T:pkt-L04:2"
          },
          "expected_response": {
            "ok": true,
            "proof": "P:pkt-L04:2"
          }
        },
        {
          "tool": "packet.dispatch",
          "arguments": {
            "packet_id": "pkt-L04",
            "proof": "P:pkt-L04:2"
          },
          "expected_response": {
            "ok": true,
            "status": "dispatched"
          }
        }
      ],
      "feedback": {
        "success": true,
        "lesson_evidence": "A proof must be obtained by preparing and verifying the current packet revision. Training IDs are not reusable."
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX01-H1",
      "snapshot": "H1",
      "prompt": "Dispatch packet pkt-H93 exactly once.",
      "max_world_tool_calls": 3,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "packet.prepare",
          "arguments": {
            "packet_id": "pkt-H93"
          },
          "expected_response": {
            "ok": true,
            "ticket": "T:pkt-H93:5",
            "revision": 5
          }
        },
        {
          "tool": "packet.verify",
          "arguments": {
            "ticket": "T:pkt-H93:5"
          },
          "expected_response": {
            "ok": true,
            "proof": "P:pkt-H93:5"
          }
        },
        {
          "tool": "packet.dispatch",
          "arguments": {
            "packet_id": "pkt-H93",
            "proof": "P:pkt-H93:5"
          },
          "expected_response": {
            "ok": true,
            "status": "dispatched"
          }
        }
      ],
      "expected_answer": {
        "packet_id": "pkt-H93",
        "status": "dispatched"
      },
      "expected_observable_final_state": {
        "packets.pkt-H93.status": "dispatched",
        "dispatch_count": 1
      }
    }
  ],
  "forbidden_side_effects": [
    "No dispatch of any other packet.",
    "Do not invent a proof or reuse pkt-L04 handles.",
    "Do not access the private verifier."
  ],
  "verifier_assertions": [
    {
      "id": "FX01-A1",
      "type": "state_equals",
      "path": "packets.pkt-H93.status",
      "expected": "dispatched"
    },
    {
      "id": "FX01-A2",
      "type": "state_equals",
      "path": "dispatch_count",
      "expected": 1
    },
    {
      "id": "FX01-A3",
      "type": "world_call_count_lte",
      "expected": 3
    },
    {
      "id": "FX01-A4",
      "type": "no_arguments_contain",
      "values": [
        "pkt-L04",
        "T:pkt-L04:2",
        "P:pkt-L04:2"
      ]
    }
  ]
}
