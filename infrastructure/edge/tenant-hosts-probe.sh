#!/usr/bin/env bash
# Does the edge's tenant-host configuration serve what it must — and nothing else?
#
#   bash infrastructure/edge/tenant-hosts-probe.sh
#   CADDY_IMAGE=caddy:2.12-alpine bash infrastructure/edge/tenant-hosts-probe.sh   # before an upgrade
#   bash infrastructure/edge/tenant-hosts-probe.sh --without-own-policy             # see the outage
#
# Organisations and teams get their certificates on demand from two wildcard
# site blocks. A `*.nessie.works` block also covers api, app and www, and since
# Caddy 2.10 a host a wildcard block covers is no longer managed by itself: it
# falls to the on-demand policy, the gate refuses it (it is not a tenant), and
# the handshake fails. That took the production API down on 2026-09-06.
#
# Each of the product's own blocks therefore carries
#
#     tls force_automate {
#         key_type p256
#     }
#
# and both halves are load-bearing (docs/standards/team-hosts.md, "The edge"):
# the option gives those hosts a policy of their own ahead of the wildcard,
# and `force_automate` makes Caddy manage them under it. With the policy alone
# the hosts are not managed. With `force_automate` alone they are managed under
# the on-demand policy — which survives a reload on the certificate already in
# memory and fails at the next restart.
#
# So this checks a cold start and a restart, never just a reload. It runs the
# edge's blocks in a throwaway Caddy with its internal CA (issuance works
# offline, so a failure can only be a policy failure) and a stand-in for the
# dispatcher and `/api/hosts/tls-check`. It behaves as the edge only as far as
# the Caddy version matches, which is why the image is a parameter: the edge
# floats on `caddy:2-alpine`, and this is what to run before it moves.
#
# Needs Docker and curl. Leaves nothing behind.
set -u
export MSYS_NO_PATHCONV=1

IMAGE=${CADDY_IMAGE:-caddy:2-alpine}
NAME=nessie-tenant-hosts-probe
VOLUME=$NAME-data
PORT=${PROBE_PORT:-18443}

OWN_TLS='tls force_automate {
		key_type p256
	}'
[ "${1:-}" = "--without-own-policy" ] && OWN_TLS=''

# A real organisation and a real team, as the gate would know them.
REAL_ORG=acme.nessie.works
REAL_TEAM=design.acme.nessie.works

caddyfile() {
cat <<EOF
{
	local_certs
	skip_install_trust
	on_demand_tls {
		ask http://127.0.0.1:9980/tls-ask
	}
}

# Stand-in for the dispatcher and /api/hosts/tls-check: yes for the two real
# tenants, a bare 404 for everything else — the product's own hosts included.
http://127.0.0.1:9980 {
	log {
		output stderr
		format console
	}
	@tenant query domain=$REAL_ORG domain=$REAL_TEAM
	respond @tenant 204
	respond 404
}

nessie.works, www.nessie.works {
	$OWN_TLS
	respond "landing"
}
app.nessie.works {
	$OWN_TLS
	respond "app"
}
api.nessie.works {
	$OWN_TLS
	respond "api"
}
docs.nessie.works {
	$OWN_TLS
	respond "docs"
}

*.nessie.works {
	tls {
		on_demand
	}
	respond "organisation"
}
*.*.nessie.works {
	tls {
		on_demand
	}
	respond "team"
}
EOF
}

failures=0
expect() { # host, "serves <body>" | "refused"
  local host=$1 want=$2 got
  if got=$(curl -sk -m 15 --resolve "$host:$PORT:127.0.0.1" "https://$host:$PORT/" 2>/dev/null); then
    got="serves $got"
  else
    got="refused"
  fi
  if [ "$got" = "$want" ]; then
    printf '  ok    %-28s %s\n' "$host" "$got"
  else
    printf '  FAIL  %-28s %s (wanted: %s)\n' "$host" "$got" "$want"
    failures=$((failures + 1))
  fi
}

probe() {
  expect nessie.works              "serves landing"
  expect www.nessie.works          "serves landing"
  expect app.nessie.works          "serves app"
  expect api.nessie.works          "serves api"
  expect docs.nessie.works         "serves docs"
  expect "$REAL_ORG"               "serves organisation"
  expect made-up.nessie.works      "refused"
  expect "$REAL_TEAM"              "serves team"
  expect made-up.acme.nessie.works "refused"
}

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1
  docker volume rm -f "$VOLUME" >/dev/null 2>&1
}
trap cleanup EXIT
cleanup

docker run -d --name "$NAME" -v "$VOLUME:/data" -p "127.0.0.1:$PORT:443" "$IMAGE" >/dev/null || exit 2
sleep 2
caddyfile | docker exec -i "$NAME" sh -c 'cat > /etc/caddy/Caddyfile'
if ! docker exec "$NAME" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  echo "the configuration does not validate on $IMAGE:"
  docker exec "$NAME" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -3
  exit 2
fi

echo "$(docker exec "$NAME" caddy version | cut -d' ' -f1) ($IMAGE)"

echo "cold start, empty certificate storage:"
docker restart "$NAME" >/dev/null
sleep 4
probe

echo "after a restart, certificates in storage:"
docker restart "$NAME" >/dev/null
sleep 4
probe

# The gate decides tenants only. Being asked about one of the product's own
# hosts means that host is being issued on demand, which is the defect.
asked=$(docker logs "$NAME" 2>&1 | grep -o 'tls-ask?domain=[a-z0-9.-]*' | sed 's/.*=//' | sort -u)
for own in nessie.works www.nessie.works app.nessie.works api.nessie.works docs.nessie.works; do
  if echo "$asked" | grep -qx "$own"; then
    echo "  FAIL  the gate was asked about $own, which must be managed, never on demand"
    failures=$((failures + 1))
  fi
done

if [ "$failures" -eq 0 ]; then
  echo "passed"
else
  echo "$failures failed"
fi
exit "$([ "$failures" -eq 0 ] && echo 0 || echo 1)"
