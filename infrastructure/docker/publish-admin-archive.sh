#!/bin/sh
set -eu

# A shared named volume outlives blue-green nginx containers. Public objects are
# content addressed; manifests are published only after their objects exist.
seed="${NESSIE_ADMIN_ARCHIVE_SEED:-/opt/nessie-admin-release}"
archive="${NESSIE_ADMIN_ARCHIVE_PATH:-/usr/share/nginx/html/.nessie-native-admin}"
mkdir -p "$archive/objects" "$archive/manifests" "$archive/notes"
temporary=''
trap '[ -z "$temporary" ] || rm -f "$temporary"' EXIT
trap 'exit 1' HUP INT TERM

publish_file() {
  source="$1"
  destination="$2"
  if [ -f "$destination" ]; then
    cmp -s "$source" "$destination" || {
      echo 'Refusing to overwrite an immutable admin release file' >&2
      exit 1
    }
    return
  fi
  temporary="$(mktemp "$archive/.publishing.XXXXXX")"
  cp "$source" "$temporary"
  chmod 644 "$temporary"
  # Atomic no-clobber publication also handles two starting replicas. A winner
  # must contain identical bytes; neither replica may overwrite the other.
  if ! ln "$temporary" "$destination" 2>/dev/null; then
    cmp -s "$source" "$destination" || {
      echo 'Concurrent admin release publication disagrees' >&2
      exit 1
    }
  fi
  rm -f "$temporary"
  temporary=''
}

for source in "$seed"/objects/*; do
  [ -f "$source" ] || continue
  publish_file "$source" "$archive/objects/$(basename "$source")"
done
for source in "$seed"/manifests/*.json; do
  [ -f "$source" ] || continue
  publish_file "$source" "$archive/manifests/$(basename "$source")"
done

for source in "$seed"/notes/*.json; do
  [ -f "$source" ] || continue
  publish_file "$source" "$archive/notes/$(basename "$source")"
done

# Pre-audience releases mixed private notes, month indexes and runtime JSON
# under objects/. Only expose JSON from a reviewed seed or a runtime manifest.
# Keep immutable originals for rollback. Hard links cost no duplicate storage.
if [ -f "$seed/release-id" ]; then
  public="$archive/.public"
  mkdir -p "$public/objects" "$public/notes" "$public/manifests"
  expose() {
    [ -f "$2" ] || ln "$1" "$2" 2>/dev/null || cmp -s "$1" "$2"
  }
  id="$(cat "$seed/release-id")"
  grep -q '^{"schema":1,"audience":"system",' "$seed/notes/$id.json"
  while read -r name; do
    expose "$archive/objects/$name" "$public/objects/$name"
  done < "$seed/note-objects"
  expose "$archive/notes/$id.json" "$public/notes/$id.json"

  # Publish each runtime once. Only the generator's fixed file record
  # shape is admitted. Note bodies and indexes were never in these manifests.
  for manifest in "$archive"/manifests/*.json; do
    name="${manifest##*/}"
    [ ! -f "$public/manifests/$name" ] || continue
    temporary="$(mktemp "$archive/.runtime-json.XXXXXX")"
    awk -v RS='}' '
      /"url":"[^"]+[.]json","bytes":[0-9]+,"sha256":"[a-f0-9]+"$/ {
        sub(/^.*"sha256":"/, ""); sub(/"$/, "")
        if (length == 64) print $0 ".json"
      }
    ' "$manifest" > "$temporary"
    while read -r object; do
      expose "$archive/objects/$object" "$public/objects/$object"
    done < "$temporary"
    rm -f "$temporary"
    temporary=''
    expose "$manifest" "$public/manifests/$name"
  done
fi
