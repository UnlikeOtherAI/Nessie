#!/bin/sh
set -eu

# This runs only when a verified image starts, never while CI builds it.
seed="${NESSIE_ADMIN_ARCHIVE_SEED:-/opt/nessie-admin-release}"
archive="${NESSIE_ADMIN_ARCHIVE_PATH:-/usr/share/nginx/html/.nessie-native-admin}"
pointer="${NESSIE_ADMIN_VERSION_POINTER:-/usr/share/nginx/html/.nessie-native-admin-version.json}"
id="$(cat "$seed/release-id")"
base="$(cat "$seed/release-base")"
printf '%s\n' "$id" | grep -Eq '^[a-f0-9]{64}$'
printf '%s\n' "$base" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.0$'
mkdir -p "$archive/releases"

# Kernel-owned lock releases on crashes, including container termination.
exec 9>"$archive/.release-lock"
flock -x 9
ledger="$archive/.release-ledger"
if [ ! -s "$ledger" ]; then
  for existing in "$archive"/releases/*.json; do
    [ ! -f "$existing" ] || { echo 'Numbered admin releases exist without their ledger' >&2; exit 1; }
  done
fi
touch "$ledger"
label="$(awk -v id="$id" -v base="$base" '
  function valid(v) { return v ~ /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/ }
  function compare(a,b, x,y,i) {
    split(a,x,"."); split(b,y,".")
    for (i=1;i<=3;i++) if (x[i]+0 != y[i]+0) return x[i]+0 > y[i]+0 ? 1 : -1
    return 0
  }
  { if (NF != 2 || length($1) != 64 || $1 !~ /^[a-f0-9]+$/ || !valid($2) ||
      seenId[$1]++ || seenVersion[$2]++) { bad=1; exit }
    if ($1 == id) found=$2
    if (!latest || compare($2,latest)>0) latest=$2
  }
  END {
    if (bad) exit 1
    if (found) print found
    else if (!latest || compare(base,latest)>0) print base
    else { split(latest,v,"."); printf "%d.%d.%d\n",v[1],v[2],v[3]+1 }
  }' "$ledger")"

temporary=''
trap '[ -z "$temporary" ] || rm -f "$temporary"' EXIT
trap 'exit 1' HUP INT TERM
if ! grep -q "^$id " "$ledger"; then
  temporary="$(mktemp "$archive/.numbering.XXXXXX")"
  cat "$ledger" > "$temporary"
  printf '%s %s\n' "$id" "$label" >> "$temporary"
  mv "$temporary" "$ledger"
  temporary=''
fi
# The ledger commits first. A restart repairs missing metadata with the SAME number.
temporary="$(mktemp "$archive/.numbering.XXXXXX")"
printf '{"schema":1,"version":"%s","releaseVersion":"%s"}\n' "$id" "$label" > "$temporary"
destination="$archive/releases/$id.json"
if [ -f "$destination" ]; then
  cmp -s "$temporary" "$destination" || { echo 'Admin release number disagrees with ledger' >&2; exit 1; }
  rm "$temporary"
else
  chmod 644 "$temporary"
  mv "$temporary" "$destination"
fi

# Rebuild the public index from the existing ledger, omitting reservations
# whose numbered descriptors were never finished. Ledger order is allocation
# order, so starting an older image keeps its original place in the history.
temporary="$(mktemp "$archive/.numbering.XXXXXX")"
awk -v archive="$archive" '
  {
    catalog=archive "/.public/notes/" $1 ".json"
    if ((getline entry < catalog) <= 0) { close(catalog); next }
    close(catalog)
    descriptor=archive "/releases/" $1 ".json"
    if ((getline line < descriptor) > 0) releases[++count]=line
    close(descriptor)
  }
  END {
    printf "{\"schema\":1,\"releases\":["
    for (i=count;i>0;i--) printf "%s%s", (i==count ? "" : ","), releases[i]
    print "]}"
  }' "$ledger" > "$temporary"
chmod 644 "$temporary"
mv "$temporary" "$archive/release-history.json"

temporary="$(mktemp "$(dirname "$pointer")/.version.XXXXXX")"
sed "s/\"schema\":1,/\"schema\":1,\"releaseVersion\":\"$label\",/" "$seed/current.json" > "$temporary"
chmod 644 "$temporary"
mv "$temporary" "$pointer"
temporary=''
printf 'Admin release %s (%s)\n' "$label" "$id"
