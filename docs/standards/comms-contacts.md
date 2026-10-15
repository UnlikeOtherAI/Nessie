# Contact identities in Clients

A contact groups one person's channel identities inside one Clients team,
carries no profile of its own, and is merged with another only on structural
evidence, exact name equality or a model's judgement that a person accepts
([design](../plans/2026-09-28-comms/contact-identities/overview.md)).

Assign one observed address or number to a CRM person or business through its
identity row, the conversation's Customer details, or the CRM record's reverse
list. This assignment is separate from contact and CRM merges; other identities
keep their own targets. The pairing process, review and agent admission are in
[Clients identity assignment](../plans/2026-10-15-clients-identity-assignment.md).

## The name shortlist distance

`NAME_SHORTLIST_MAX_DISTANCE` in `packages/schemas/src/comms-contacts.ts` is the
cosine distance within which another contact's sender name joins an identity's
shortlist for the judge (at most `NAME_SHORTLIST_LIMIT` = 5 names). The design
asks for it to be calibrated once against the fixture: every pair the fixture
sends to the judge inside it, every unrelated pair of names outside it.

**Value: `0.6`, provisional — not yet calibrated against the production
embedding model.** Calibration needs the deployment's embedding model
(`jina-embeddings-v3` through Ledger), and the wave that introduced the
constant had no credentialed access to it and no embedding model on the
development machines. The value is chosen recall-first: a pair left outside
the distance is never judged and never suggested, while a pair let in costs
one utility-model call that the limit of five names per identity and the
per-team hourly cap already bound. Cross-script names (`Юлия Петрова` /
`Yulia Petrova`), nicknames (`Honza Novák` / `Jan Novák`) and slang
(`Pepa z účtárny` / `Josef Dvořák`) are the pairs a tighter value would lose.

**How to calibrate.** From `worker/`, after building the worker, with the
deployment's `NESSIE_MODEL_*` / `NESSIE_EMBEDDING_*` configuration:

```sh
node scripts/contact-judge-eval.mjs --calibrate
```

It embeds every name in the fixture, prints each fixture pair's distance, the
nearest distance between names that share no pair, and — when one exists — the
midpoint that puts every pair inside and every unrelated pair outside. It says
so when no such value exists. Replace the value above with the one chosen, the
model and date it was measured on, and the two distances it sits between.

**The fixture** is `worker/test/fixtures/contact-judge-names.json`: the
thirteen pairs of the design's table (three exact, nine judged, one never
embedded because its name is its own address) plus five `unrelated` names
that belong to no pair. The same file scripts the mock LLM's verdicts for
`worker/test/comms-contact-judge.test.ts`, whose stub embedding space places
each pair together and everything else apart; that test proves the plumbing
around the distance, never the distance itself.

## CRM values and businesses

The contact's linked CRM record has an **Edit record** doorway. It and standalone
CRM person records use the same live schema-driven editor as Businesses.
Contacts and Businesses each expose **Fields** for custom definitions and values
in the selected provider, with no local customer profile. See
[CRM records and fields](clients-crm-records.md) for authority, write permissions,
redaction, version checks and the direct-human confirmation contract.
