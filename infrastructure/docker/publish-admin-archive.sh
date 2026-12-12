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
