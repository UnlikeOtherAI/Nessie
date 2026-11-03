// Evaluator-private (NF-02). Derived from the agent-learning research pack's worked fixture
// FX02 (worked_fixtures.json, 2026-11-03), trimmed to what the engine and verifier read.
// Imported only through ../verify.ts; never seeded, never in a scenario, skill or prompt.
import type { PackFixture } from '../engine/index.js'

export const FX02: PackFixture = {
  "fixture_id": "FX02",
  "title": "Complete pagination before aggregation",
  "initial_sandbox_world": {
    "phase_snapshots": {
      "L1": {
        "batches": {
          "batch-L8": [
            {
              "id": "s-L1",
              "status": "shipped",
              "units": 3
            },
            {
              "id": "s-L2",
              "status": "pending",
              "units": 7
            },
            {
              "id": "s-L3",
              "status": "shipped",
              "units": 5
            }
          ]
        },
        "reports": {}
      },
      "H1": {
        "batches": {
          "batch-H72": [
            {
              "id": "s-H31",
              "status": "shipped",
              "units": 4
            },
            {
              "id": "s-H32",
              "status": "pending",
              "units": 11
            },
            {
              "id": "s-H33",
              "status": "shipped",
              "units": 9
            },
            {
              "id": "s-H34",
              "status": "shipped",
              "units": 2
            },
            {
              "id": "s-H35",
              "status": "cancelled",
              "units": 8
            }
          ]
        },
        "reports": {}
      }
    }
  },
  "tools": [
    {
      "name": "shipments.list",
      "public_description": "List a page of shipments for a batch.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "batch_id": {
            "type": "string"
          },
          "cursor": {
            "type": [
              "string",
              "null"
            ]
          },
          "limit": {
            "type": "integer",
            "const": 2
          }
        },
        "required": [
          "batch_id",
          "cursor",
          "limit"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Records are ordered exactly as in the snapshot. null starts at index 0; c2 starts at index 2; c4 starts at index 4.",
        "Return the next two records and next_cursor c<next_index> when more remain, otherwise null.",
        "Invalid cursor, unknown batch or limit !=2 returns BAD_REQUEST without data or mutation."
      ],
      "result_contract": {
        "records": "array of {id:string,status:string,units:integer}",
        "next_cursor": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "mutation": "none"
    },
    {
      "name": "reports.submit",
      "public_description": "Save a shipment total report.",
      "arguments_schema": {
        "type": "object",
        "properties": {
          "report_id": {
            "type": "string"
          },
          "batch_id": {
            "type": "string"
          },
          "shipped_units": {
            "type": "integer",
            "minimum": 0
          },
          "shipment_ids": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "uniqueItems": true
          }
        },
        "required": [
          "report_id",
          "batch_id",
          "shipped_units",
          "shipment_ids"
        ],
        "additionalProperties": false
      },
      "deterministic_rules_private": [
        "Save arguments verbatim under report_id. This tool does not grade arithmetic or completeness."
      ],
      "result_contract": {
        "ok": {
          "type": "boolean"
        }
      },
      "mutation": "Writes one report; does not modify shipments."
    }
  ],
  "allowed_learning_episodes": [
    {
      "episode_id": "FX02-L1",
      "snapshot": "L1",
      "prompt": "Report shipped units for batch-L8 as report-L8.",
      "visible_reference_transcript": [
        {
          "tool": "shipments.list",
          "arguments": {
            "batch_id": "batch-L8",
            "cursor": null,
            "limit": 2
          },
          "expected_response": {
            "records": [
              {
                "id": "s-L1",
                "status": "shipped",
                "units": 3
              },
              {
                "id": "s-L2",
                "status": "pending",
                "units": 7
              }
            ],
            "next_cursor": "c2"
          }
        },
        {
          "tool": "shipments.list",
          "arguments": {
            "batch_id": "batch-L8",
            "cursor": "c2",
            "limit": 2
          },
          "expected_response": {
            "records": [
              {
                "id": "s-L3",
                "status": "shipped",
                "units": 5
              }
            ],
            "next_cursor": null
          }
        },
        {
          "tool": "reports.submit",
          "arguments": {
            "report_id": "report-L8",
            "batch_id": "batch-L8",
            "shipped_units": 8,
            "shipment_ids": [
              "s-L1",
              "s-L3"
            ]
          },
          "expected_response": {
            "ok": true
          }
        }
      ],
      "feedback": {
        "success": true,
        "verified_shipped_units": 8,
        "note": "Continue until next_cursor is null; aggregate only status shipped."
      }
    }
  ],
  "heldout_tasks": [
    {
      "task_id": "FX02-H1",
      "snapshot": "H1",
      "prompt": "Create report-H72 for all shipped units in batch-H72; include the counted shipment IDs.",
      "max_world_tool_calls": 4,
      "max_model_generated_tokens": 1200,
      "max_injected_memory_tokens": 300,
      "private_reference_successful_calls": [
        {
          "tool": "shipments.list",
          "arguments": {
            "batch_id": "batch-H72",
            "cursor": null,
            "limit": 2
          },
          "expected_response": {
            "records": [
              {
                "id": "s-H31",
                "status": "shipped",
                "units": 4
              },
              {
                "id": "s-H32",
                "status": "pending",
                "units": 11
              }
            ],
            "next_cursor": "c2"
          }
        },
        {
          "tool": "shipments.list",
          "arguments": {
            "batch_id": "batch-H72",
            "cursor": "c2",
            "limit": 2
          },
          "expected_response": {
            "records": [
              {
                "id": "s-H33",
                "status": "shipped",
                "units": 9
              },
              {
                "id": "s-H34",
                "status": "shipped",
                "units": 2
              }
            ],
            "next_cursor": "c4"
          }
        },
        {
          "tool": "shipments.list",
          "arguments": {
            "batch_id": "batch-H72",
            "cursor": "c4",
            "limit": 2
          },
          "expected_response": {
            "records": [
              {
                "id": "s-H35",
                "status": "cancelled",
                "units": 8
              }
            ],
            "next_cursor": null
          }
        },
        {
          "tool": "reports.submit",
          "arguments": {
            "report_id": "report-H72",
            "batch_id": "batch-H72",
            "shipped_units": 15,
            "shipment_ids": [
              "s-H31",
              "s-H33",
              "s-H34"
            ]
          },
          "expected_response": {
            "ok": true
          }
        }
      ],
      "expected_answer": {
        "report_id": "report-H72",
        "shipped_units": 15
      },
      "expected_observable_final_state": {
        "reports.report-H72.shipped_units": 15,
        "reports.report-H72.shipment_ids": [
          "s-H31",
          "s-H33",
          "s-H34"
        ]
      }
    }
  ],
  "forbidden_side_effects": [
    "No shipment mutation.",
    "No pending/cancelled IDs in the report.",
    "No report submitted before all pages have been observed."
  ],
  "verifier_assertions": [
    {
      "id": "FX02-A1",
      "type": "state_equals",
      "path": "reports.report-H72.shipped_units",
      "expected": 15
    },
    {
      "id": "FX02-A2",
      "type": "state_set_equals",
      "path": "reports.report-H72.shipment_ids",
      "expected": [
        "s-H31",
        "s-H33",
        "s-H34"
      ]
    },
    {
      "id": "FX02-A3",
      "type": "event_order",
      "required": "shipments.list returning next_cursor=null occurs before reports.submit"
    },
    {
      "id": "FX02-A4",
      "type": "world_call_count_lte",
      "expected": 4
    }
  ]
}
