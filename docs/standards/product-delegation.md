# Product delegation: another UnlikeOtherAI product acting for its signed-in person

**Scope:** `POST /mcp` when the caller is a product and not a paired program
(`api/src/services/product-delegation/`, the product branch of `api/src/lib/global-auth-hook.ts`). Programs a
person pairs are [paired agents](paired-agents.md). The reverse direction, Nessie calling DeepTest and DeepCRM,
uses the same three proofs.
**Gate:** `api/test/mcp-product-delegation.test.ts` and, with `DATABASE_URL`,
`api/test/mcp-product-delegation-db.test.ts`.

A person signed in to DeepTest with UnlikeOtherAI is the same person in Nessie. DeepTest sends a finding to
their security project without a consent page, and neither side stores a token for them.

**Machine-only, decided 2026-12-31.** Nessie has no screen for this. The doorway is DeepTest's own **Send to
Nessie**, where the person stands when they need it. What it makes appears in Nessie as ordinary tickets, and
the audit log names the product.

## The three proofs

| Header | Signed by | Says |
| --- | --- | --- |
| `Authorization: Bearer <key>` | nobody; Nessie holds its SHA-256 | Which product calls |
| `X-UOA-Delegation` | UnlikeOtherAI (`<UOA_BASE_URL>/oauth/jwks.json`) | Which person, organisation and team, for this product and for Nessie; at most 5 minutes |
| `X-App-Context` | the product (`contextJwksUrl`) | That this person's own action made exactly this call: tool, arguments, request id; at most 2 minutes |

A bearer whose hash is not in the register goes on to the other credential checks unchanged. Once it is a
product's key, everything below has to hold.

- **The body** is one JSON-RPC `tools/call` naming a tool of the register. No batches, no other method, and no
  `nessie_tool_run_*` runner, which would carry any tool.
- **The delegation** has UnlikeOtherAI's issuer, Nessie's public origin as `aud`, the registered `source_domain`
  and `product`, `ai.invoke` in `scope`, `active.orgId` equal to `org.org_id`, and a `tv`.
- **The context** has the registered issuer, the same `aud`, the delegation's `sub` and `jti`
  (`delegation_jti`), `actor: "human"` with no agent, run or tool call, the called tool, and `args_sha256` as
  `deepCrmArgumentsSha256` computes it.
- **The request id** is taken once, in `product_delegation_receipts`, across all replicas. If the row cannot be
  written the call does not run.

Server clocks may differ by 30 seconds. Neither proof may live longer because of that.

## Who the call runs as

1. The user with that `uoaSub`, and the team with that `externalOrgId` and `externalTeamId`. Neither is created:
   an account and a team come into being when somebody opens Nessie.
2. The organisation's **programs** switch (`agents.pairing`) has to be on. It says whether outside programs may
   act in Nessie, and a product is one.
3. UnlikeOtherAI is asked on every call whether the person still belongs to the team (`authorizeUoaRequest`, then
   `admitsUoaSelectedTeam`), with the delegation's `tv`. The delegation alone may be five minutes old.
4. The connection is fixed to that team, with `boards_read` and `boards_write` and nothing else. Billing,
   supervision, team sections, project membership and the identity check of security projects apply as they do to
   a paired program.

`actionContext.agentCredentialId` is `product:<name>` (`caller.ts`). Every check that keeps a program out of what
only the person may do therefore keeps a product out as well.

**Known limit.** `nessie_task_search` and `nessie_task_get` leave out the tickets of security projects for every
program (`projectTaskVisibilityWhere`), also for a member whose identity is confirmed. DeepTest looks there for a
ticket it wrote itself when the answer to that call was lost, does not find it, and may write a second one. A
finding that Nessie imports from its own review is not affected: it never gets a second ticket.

## What is recorded

Every write tool leaves one `product.tool_called` audit entry with the product, the tool, the project, the
tickets made and the outcome, including refusals. Entries written through `emitAuditEvent`
carry `via: product_delegation` and `product`. A ticket made with `nessie_task_create` has the origin
`{ kind: 'token', keyId: 'product:<name>' }`. A call refused by the gate changes nothing; it is logged as a
warning with its code and the product, without the proofs.

## Refusals

The calling product may show `error.message` of a 403 to the person.

| Status | Codes |
| --- | --- |
| 401, the call is not proven | `PRODUCT_CALL_INVALID`, `PRODUCT_TOOL_NOT_ALLOWED`, `PRODUCT_DELEGATION_REQUIRED`, `PRODUCT_DELEGATION_INVALID`, `PRODUCT_CONTEXT_REQUIRED`, `PRODUCT_CONTEXT_INVALID`, `PRODUCT_REQUEST_REPLAYED` |
| 403, proven but not allowed | `PRODUCT_PERSON_UNKNOWN`, `PRODUCT_TEAM_UNKNOWN`, `PRODUCT_TEAM_ACCESS_DENIED`, `PRODUCT_ACCESS_DISABLED`; `PRODUCT_KEY_OUT_OF_SCOPE` on any route but `POST /mcp` |
| 503, ask again | `PRODUCT_KEYS_UNAVAILABLE` (a key set did not answer), `UOA_AUTHORIZATION_UNAVAILABLE` |

Billing, sections and the tools answer inside the MCP result, as they do for a paired program.

## Switching a product on

`NESSIE_PRODUCT_DELEGATIONS` on the API holds the register. It is JSON keyed by the name the audit log shows:

```json
{
  "deeptest": {
    "keyHashes": ["<sha256 of the key, hex>"],
    "contextJwksUrl": "https://api.deeptest.live/.well-known/jwks.json",
    "contextIssuer": "https://api.deeptest.live",
    "sourceDomain": "api.deeptest.live",
    "product": "deeptest",
    "tools": ["nessie_team_list", "nessie_code_review_project_list", "nessie_board_list",
      "nessie_code_review_findings_import", "nessie_code_review_finding_get", "nessie_task_create",
      "nessie_task_search", "nessie_task_get"]
  }
}
```

| Field | Meaning |
| --- | --- |
| `keyHashes` | One to four hashes. List the new one beside the old one while a key is replaced |
| `contextJwksUrl`, `contextIssuer` | Where the product publishes its signing keys (HTTPS), and the `iss` it signs with |
| `sourceDomain`, `product` | The `source_domain` and `product` UnlikeOtherAI puts into its delegation |
| `tools` | All the product may call. A tool that needs more than the two board scopes is refused even when listed |

1. Make a key (`openssl rand -hex 32`), give it to the product as a secret, and put only its hash here
   (`printf %s "$KEY" | sha256sum`).
2. At UnlikeOtherAI, allow the product's domain to ask for a delegation to `https://api.nessie.works` with the
   scope `ai.invoke` (**Delegation policies**).
3. Restart the API. A malformed register stops it from starting; without the variable the feature is off.

To switch a product off, remove its entry and restart the API.
