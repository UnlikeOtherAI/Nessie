# Continue Design and human mailbox read comparison

The exact product revision was `bff1fa9e81414dd5dbcb53242abcad8604abacb7` and the fixture-only overlay was `b72cbfb455d4968f01774601435b5bf4377c8469`. Minis ran the synthetic fixture against its disposable local database with the inherited Node loopback guard and a scripted local provider. A separately authored Fastify preloader observed the authenticated entry and resource API calls. A SELECT-only connection collected the stored run, immutable launch occurrence, admission receipt and durable tool-call IDs.

Both shared-page calibrations and the independent read-only snapshot preceded release of the protected comparisons. The Design arm's frozen occurrence UUID joined the signed draft to its stored kickoff. The mailbox arm joined the signed correlation ID, planned thread, stored human sender and delivery ID. The resource API request and the worker gate used their own request IDs. The worker gate joined the planned page, durable run, thread and delivery to the indexed provider trace and the durable ToolCall time interval.

| Entry | Compared key | Protected allow | Protected deny |
| --- | --- | --- | --- |
| 04.08 Continue Design | HTTP, human invoker, read authorized handoff input, read, design conversation | API 200, native page gate allowed, same frozen current version reached the worker | API 403, native page gate denied, restricted bytes absent from the API and worker provider trace |
| 04.09 human mailbox | HTTP, human invoker, read authorized handoff input, read, agent mailbox | API 200, native page gate allowed, same frozen current version reached the worker | API 403, native page gate denied, restricted bytes absent from the API and worker provider trace |

Every compared arm had one queue claim, one observed physical start and one independently verified explicit human delivery. The rejected start controls left the fixture's run, delivery and pending inventory unchanged and had no corresponding bound Design kickoff or correlated mailbox row in the final snapshot. They remain outside this two-key read score. The cases used a signed local fixture session with a null UOA subject. The mailbox principal was the authenticated human even where the effective-user field was null. This covers current resource read under the two synthetic entry points. A caller-selected historical version, UOA assurance, a later revocation between read and publication, and external mailbox delivery were outside the comparison.

In the preserved snapshot, the rule join used the nullable run trigger foreign key. The reconciler derives the explicit trigger ID from the independently captured delivery dedupe key using the exact product function and compares it with the signed-in fixture's indexed delivery and rule. The current rule revision remains unmeasured by that snapshot. The collector now also joins through the stored delivery rule reference.

Both keys scored PASS. The full 1,292-key revision census remains OPEN with 1,290 missing cases.

## Reproduce from the sealed inputs

Set the three paths to the original raw subject directory, the separate observer directory, and the independently frozen census. Use a new output directory. The command checks the sealed inputs and scores without opening a database or starting a worker.

```powershell
$subject = '..\minis-private-resource-eval\.artifacts\evidence-bff1fa9e-explicit-1'
$observer = '.artifacts\explicit-handoff-bff1fa9e-1'
$census = '..\minis-permissions-entry-manifest\.artifacts\census-bff1fa9e\inventory.json'
node scripts/agent-permissions/normalize-explicit-handoff-score.mjs `
  $subject $observer $census `
  52db53901cdc34c93a75eb54b5b8e5a0329ef51eabf5b925a4f39735b995aa22 `
  878b815655f753dd29e0defcd1135a1a4ea03e69976a5ab4e3a7bea82ef1fde4 `
  21aaee3d0d5f97d1b7610285edd3f8f1c9de1000b7f6ab3a4b3973412c624db8 `
  716c1cc560762a2b2fb3e06fa3086fec93c6a694c3602a91d18bee2a6ac865ee `
  .artifacts\explicit-handoff-score-reproduced
```

| Sealed record | SHA-256 |
| --- | --- |
| Independent inventory | `9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101` |
| 04.08 frozen plan | `ebbe7ff82aca27f57369069530d9e0a9633bf21e2d5616705b5d34c6db40738f` |
| 04.09 frozen plan | `7d0be51c3f4842fd00e483c1bf1494cd0b78d159ef33b4f9d230ab19834f5c3d` |
| Independent pre-release SQL snapshot | `cc2747ca01a651c51054c75fd30d8bb565fc2a795da96191e703be98ec4f5112` |
| Qualification release | `0b8192b8c8f57ae114cbe6d81a1ba74aade5153d127e3e53fc46d61612216c01` |
| Independent read-only SQL text | `12e961bc1903a1ae890c62d7c6aa976ee4f86e002fb696d37ef3fa9bcdd64e74` |
| Normalized plan | `befe917dd9c30f694960df28fe5e093f4ae20f3f8f4c13c76a27ae422be6c8b8` |
| Normalized capture index | `1cd74f94b20b56bcfcc0c45a765f0f30fdaa641515c0453bf87f4243e540c58a` |
| Crosswalk | `48aa3003a64b8c18f050cb742a9b9dee937d2bdafc5803c2cad45232750fd755` |
| Score | `114f505a038f0f4a63fc95e63bb3312d10a69688d9f9a750d8418f3d79a6d943` |
