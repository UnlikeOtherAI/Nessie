# Dashboard identity and HTTP source authority

Dashboard reads use the caller's current carried actor and the selected team.
Bound organisations consume that application's opaque human-admission receipt;
local modes use their unbound principal and active local membership. A persisted
role or a raw UOA identity is insufficient. Conversation, attachment, search,
embed and realtime adapters pass the same actor. Retained dataset history keeps
the existing Dashboard/product read ACL and does not need a healthy remote source.

## Original HTTP authority

An explicit source save creates an immutable `DashboardSourceAuthorityEpoch`.
It records stable original actor/proof references, exact organisation/team,
request/transform/schema digest and encrypted-store credential placement. No
profile, roster, plaintext key or opaque UOA custody reference is copied. The
current source pointer advances only to its own newest epoch. Original epoch
fields cannot be updated; datasets retain their accepting epoch.

The scheduler captures the current epoch and a unique attempt ID in the existing
queue. Before decrypting a credential or fetching, the worker prepares the
original actor with its application-owned admission factory. Provider HTTP stays
outside product transactions. Same-transaction consumption checks original
custody, the absolute authoritative deadline, current epoch, exact request
configuration, archive state and attempt claim before accepting bytes, a 304,
health or the latest-dataset pointer. FileService consumes the same receipt in
its storage-admission transaction. A late result cannot overwrite a reconnect,
endpoint edit, newer attempt or archived source. Repeating a hop does not renew
the original freshness deadline.

## Existing repair doorway

The home remains the project's Dashboard Designer conversation. Source health
and the existing source list identify the source; Designer's
`dashboard_source_create` accepts `sourceId` to explicitly save a credential-free
source with the actual current actor. The same API source-save body accepts that
optional ID. A secret-bearing source requires fresh entry through the existing
masked credential card / `dashboard_source_set_credential` workflow. Changing an
endpoint retires credential placement, even when only its path changes.

Migration 656 is additive. Legacy HTTP rows get no original authority or secret
adoption. They stay held until this explicit repair; old queued claims cannot
adopt the new epoch. A refused or unavailable authority settles the attempt like
any failed refresh: the claim is released, the source reads
`SOURCE_AUTHORITY_UNAVAILABLE`, its next run backs off up to six hours and the
last good dataset stays. Only an unexpected fault is left to the queue to retry. Static imports keep their independent product grants
and receive no HTTP authority epoch. They consume the current actor at import
and storage admission, then retain their original product audience.

The epoch's encrypted credential reference remains historical custody; reads
never return it. A source edit does not delete dataset history or product grants.

Migration 662 also freezes source scope after its current epoch is retired.
Drain prior API/worker source writers and refresh consumers through the existing
deploy-incompatible migration manifest before enabling these boundaries.
A private ticket screenshot read consumes the exact work's separately prepared
original owner grant; its resource callback retains the original reader internally
and never changes the agent's general effective human.
