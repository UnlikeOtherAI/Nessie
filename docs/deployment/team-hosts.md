# Serving organisations and teams at their own subdomains

Operator guide. The rule and its reasoning are in
[docs/standards/team-hosts.md](../standards/team-hosts.md); this is the runbook.

Nothing here is required unless you are turning tenant hostnames on. With
`NESSIE_TEAM_HOST_BASE_DOMAIN` unset, the feature is inert.

All of it is done **once, for the deployment**. Founding an organisation or
creating a team afterwards needs no DNS record and no edge change: the first
visit to its address has the certificate issued.

## 1. DNS

One wildcard covers every organisation and every team:

```bash
curl -s -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records" \
  -H "X-Auth-Email: $CLOUDFLARE_EMAIL" -H "X-Auth-Key: $CLOUDFLARE_API_KEY" \
  -H 'content-type: application/json' \
  --data '{"type":"A","name":"*","content":"178.105.82.46","proxied":false}'
```

`proxied:false` matters — Caddy needs to see the real connection to answer the
HTTP-01 challenge. Specific records (`api`, `app`, `www`) still win over the
wildcard, so nothing existing moves.

RFC 1034 says a wildcard matches exactly one label, and on most providers it
does. On Cloudflare it does not: `*.nessie.works` answers at any depth.
Verified against the zone's own authoritative nameserver rather than a public
resolver:

```bash
NS=$(dig +short NS nessie.works | head -1)
dig +short A a.b.c.nessie.works "@$NS"   # → 178.105.82.46
```

Re-run that check if the zone ever moves to another DNS provider — this is
provider behaviour, not a standard, and a move would silently break every team
address.

## 2. Caddy

Stock `caddy:2-alpine` is enough: certificates are issued per hostname over
HTTP-01, which needs no DNS provider module.

Three things in `/srv/infra/caddy/Caddyfile`, and the first is the one that
looks optional and is not.

### The product's own hosts carry a stanza

Every site block for a one-label hostname of ours — `nessie.works, www`, `app`,
`api`, `docs` — carries:

```caddyfile
api.nessie.works {
	tls force_automate {
		key_type p256
	}
	encode zstd gzip
	reverse_proxy nessie-api:5554 { ... }
}
```

**Without it the wildcard below takes those hosts down** — this is the
2026-09-06 outage. With only `tls force_automate` they survive the reload and
fail at Caddy's next restart. The standard has the measurements under
"The product's own hosts must carry `tls force_automate { key_type p256 }`".

### docs.nessie.works redirects to the website's docs

`docs` is a product label (`PRODUCT_RESERVED_LABELS`), so it is never a
tenant. Its block carries the stanza and sends every path to the docs home and
pages on the public website:

```caddyfile
docs.nessie.works {
	tls force_automate {
		key_type p256
	}
	@home path /
	redir @home https://nessie.works/docs permanent
	redir https://nessie.works/docs{uri} permanent
}
```

### Organisations and teams are two wildcard blocks

```caddyfile
*.nessie.works {
	encode zstd gzip
	tls {
		on_demand
	}
	reverse_proxy nessie-admin:80 {
		header_up Host {host}
		header_up X-Real-IP {remote_host}
		header_up X-Forwarded-For {remote_host}
		header_up X-Forwarded-Proto {scheme}
	}
}

*.*.nessie.works {
	encode zstd gzip
	tls {
		on_demand
	}
	reverse_proxy nessie-admin:80 {
		header_up Host {host}
		header_up X-Real-IP {remote_host}
		header_up X-Forwarded-For {remote_host}
		header_up X-Forwarded-Proto {scheme}
	}
}
```

A Caddy wildcard site address matches exactly one label, so both are needed.
No hostname is listed in either.

### The gate is asked through the dispatcher

`on_demand_tls.ask` is a **single global setting** on a proxy that fronts other
products, and another product already uses it. It points at a loopback-only
site block in the same Caddy, which forwards a `nessie.works` name to
`/api/hosts/tls-check` on `nessie-api` — with the shared secret in the
`X-Nessie-TLS-Check-Key` header, never the URL — and everything else to the
endpoint that had the setting before. Nessie must never take that setting for
itself. The standard covers what the dispatcher must keep doing under
"One `ask` endpoint, two products".

### Prove it, then reload

Before editing the live file, and **before the edge's Caddy image moves**, run
the probe. It runs these blocks in a throwaway Caddy through a cold start and a
restart — a reload alone cannot see the failure:

```bash
bash infrastructure/edge/tenant-hosts-probe.sh
CADDY_IMAGE=caddy:2.12-alpine bash infrastructure/edge/tenant-hosts-probe.sh   # a version you are about to adopt
```

Then validate a **candidate** copy before reloading. This proxy fronts every
other product on the host, and a malformed file takes all of them down:

```bash
cp /srv/infra/caddy/Caddyfile /srv/infra/caddy/Caddyfile.bak-$(date +%Y%m%d-%H%M%S)
docker cp /srv/infra/caddy/Caddyfile.candidate caddy:/tmp/Caddyfile.candidate
docker exec caddy caddy validate --config /tmp/Caddyfile.candidate --adapter caddyfile
# only then put the candidate in place and:
docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Check the product's own hosts first, straight after the reload, and put the
backup back if any of them fails:

```bash
for h in api.nessie.works app.nessie.works www.nessie.works nessie.works docs.nessie.works; do
  curl -sS -o /dev/null -w "$h %{http_code}\n" --max-time 10 "https://$h/"
done
```

## 3. Tell the API its base domain, and give the gate its key

```
NESSIE_TEAM_HOST_BASE_DOMAIN=nessie.works
NESSIE_TLS_CHECK_KEY=<the same secret the dispatcher sends>
```

The first turns the feature on: it makes `/api/hosts/resolve` answer, and
admits `https://<org>.nessie.works` and `https://<team>.<org>.nessie.works` as
CORS origins — by label comparison, so a look-alike domain ending in the same
string is still refused. Without the second the gate refuses everything and no
certificate is ever issued.

## 4. Declare the product's hostnames to UOA

In the signed config Nessie serves at `/api/auth/sso/config`:

```json
"hostnames": {
  "team_base_domain": "nessie.works",
  "reserved_labels": ["nessie", "app", "api", "vault", "ledger"]
}
```

`reserved_labels` are added to UOA's base list and cannot subtract from it, so
no tenant can take a label the product answers on. **A config change only takes
effect once the product redeploys and serves the new JWT.**

## The family address

`family.nessie.works` is a one-label host of ours, so it follows the rules
below: its Caddy block carries `tls force_automate { key_type p256 }`, and its
label (`family`) is in `PRODUCT_RESERVED_LABELS` and must be in UOA's
`reserved_labels`. To serve the app, the block proxies to `nessie-web`, whose
nginx sends `/app` and the admin's files to `nessie-admin`, instead of the
preview's `file_server`. Set `NESSIE_FAMILY_ORIGIN=https://family.nessie.works`
on the API and worker, and let UOA accept `https://family.nessie.works/app/login`
as a redirect of this integration (the signed config lists it once the
setting is there). No DNS record: the zone's wildcard answers. Add `family` to
`infrastructure/edge/tenant-hosts-probe.sh` and run it before the reload. A
family's own generated organisation label never gets a certificate:
`/api/hosts/tls-check` refuses it
([the standard](../standards/team-hosts.md#a-family-has-no-address-of-its-own)).

## Adding a hostname of our own later

A status page, a docs host — anything one label under the base domain that this
product serves itself. Before it is used:

1. Its site block carries the `tls force_automate { key_type p256 }` stanza.
2. Its label is in `PRODUCT_RESERVED_LABELS`
   (`api/src/routes/team-provisioning.ts`) and in `reserved_labels` above, so
   it can never resolve as an organisation.
3. The probe has it in its list and passes.

## Why not a wildcard certificate

One certificate for `*.nessie.works` would cover every organisation without
issuing anything per tenant. It can only be issued over DNS-01, which needs
`xcaddy` and `caddy-dns/cloudflare` — a rebuild of the shared edge, risking
every other product on the box. What it buys is escaping Let's Encrypt's ~50
certificates per registered domain per week, counted across all of
`nessie.works`. Each organisation and each team spends one, so that ceiling
bites in the hundreds of tenants, or under somebody founding them on purpose
(the standard's "Known, and not closed: issuance rate").

## Checks

```bash
# resolves to the host
dig +short design.acme.nessie.works

# the gate's answer, asked the way Caddy asks it (on the edge host)
docker exec caddy wget -q -S -O /dev/null \
  "http://127.0.0.1:9980/tls-ask?domain=acme.nessie.works" 2>&1 | head -1   # 204 for a real tenant

# certificate covers this exact hostname (one per host, issued over HTTP-01)
echo | openssl s_client -connect design.acme.nessie.works:443 \
  -servername design.acme.nessie.works 2>/dev/null \
  | openssl x509 -noout -text | grep -A1 'Subject Alternative Name'
```

Then, signed in:

- `https://design.acme.nessie.works` lands in that team without touching the
  picker. Opening a team you are not a member of leaves you on a branded
  refusal — resolution is a lookup, and the switch that follows is the check.
- `https://acme.nessie.works` opens your team there if you have exactly one,
  and Acme's directory of your teams if you have several.

## Customer-owned team addresses

The org administrator saves one custom hostname per selected team in **Admin → Enterprise**. Saving produces a team-specific TXT challenge. Test DNS checks the public routing record and that challenge before activating the address. Changing the pending name keeps the previous verified address until the replacement passes. Disconnecting removes the entry immediately. The canonical team address remains available throughout.

Run `infrastructure/edge/enterprise-domains.Caddyfile` on a dedicated HTTPS listener with persistent Caddy certificate storage and public ports 80 and 443. Give it private connectivity to the Nessie API and the existing `NESSIE_TLS_CHECK_KEY`. Set `NESSIE_CUSTOM_DOMAIN_TARGET` on the API to the DNS hostname pointing at **that listener**. Keep the shared production Caddy dispatcher serving its other products on their existing listener.

The ingress asks the API before issuing a certificate. Each visit resolves the active binding and obtains the current canonical team path through UOA. Sign-in and the authenticated app run on that canonical address. A DNS test confirms DNS only. Verify a new HTTPS visit from a signed-out browser and check the selected team after login. Repeat with the original team link.
