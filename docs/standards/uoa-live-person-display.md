# Live person display

`createLivePersonDisplayResolver` in `@nessie/team-admin` constructs one
application's display resolver. API and worker composition each create their
own instance with their own assurance resolver. Importing the module creates
no cache or mutable identity directory.

The caller first authorizes the product resources, then passes their stable
person references and exact selected organisation/team. A bound organisation
reads only stable local subject mappings. It hydrates those subjects through
UOA's selected-team roster in batches of at most 100. It never reads a copied
name, email, avatar or local membership to decide bound identity or access.

Missing upstream subjects produce explicit null display fields. Missing or
mismatched proof fails closed; transport failure remains a retryable error.
Neither case borrows a prior profile. An unbound local installation reads its
own profiles, narrowed by organisation and selected-team membership.

The existing bounded live cache owns TTL, weight, concurrency and invalidation.
Each application holds separate entries; the shared invalidation registry can
only discard entries. It cannot serve one application's data to another.

The render-free `@nessie/team-admin test:enterprise-sso` gate checks app
isolation, invalidation during an outage, exact-team proof, batching, rejection
of unrequested subjects and the local-only profile query. Run it through Turbo
with `DATABASE_URL` exported. Those projection tests use strict query fakes and
controlled upstream HTTP; they do not establish database migration coverage.
