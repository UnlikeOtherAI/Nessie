#!/usr/bin/env sh
set -eu

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
askpass_path="$tmp/askpass-path"
mkdir "$tmp/repo"
git -C "$tmp/repo" init -q

# Each token is answered for its own repository only; the rewritten URLs are
# the ones pnpm's pinned SSH specifiers become.
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='http.https://github.com/.extraheader' GIT_CONFIG_VALUE_0='AUTHORIZATION: bearer inherited' \
DEEP_AGENT_READ_TOKEN=deep-sentinel REMEMBER_READ_TOKEN=remember-sentinel scripts/with-private-package-tokens.sh sh -c '
  set -eu
  repo="$1"
  printf %s "$GIT_ASKPASS" > "$2"
  fill() {
    printf "protocol=https\\nhost=github.com\\nusername=x-access-token\\npath=%s\\n\\n" "$1" \
      | git -C "$repo" credential fill
  }
  fill UnlikeOtherAI/deep.agent.git | grep -Fx password=deep-sentinel >/dev/null
  fill UnlikeOtherAI/remember.ninja.git | grep -Fx password=remember-sentinel >/dev/null
  for path in UnlikeOtherAI/other.git UnlikeOtherAI/deep.agent.git.evil evil/deep.agent.git; do
    fill "$path" > /dev/null 2>&1 && exit 1
  done
  "$GIT_ASKPASS" "Password for '\''https://x-access-token@github.com'\'': " > /dev/null 2>&1 && exit 1
  "$GIT_ASKPASS" "Password for '\''https://x-access-token@evil.example/UnlikeOtherAI/deep.agent.git'\'': " \
    > /dev/null 2>&1 && exit 1

  url() {
    git -C "$repo" remote remove probe 2>/dev/null || true
    git -C "$repo" remote add probe "$1"
    git -C "$repo" remote get-url probe
  }
  test "$(url git@github.com:UnlikeOtherAI/deep.agent.git)" = https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git
  test "$(url ssh://git@github.com/UnlikeOtherAI/deep.agent.git)" = https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git
  test "$(url git@github.com:UnlikeOtherAI/remember.ninja.git)" = https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git
  test "$(url ssh://git@github.com/UnlikeOtherAI/remember.ninja.git)" = https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git
  test "$(url git@github.com:UnlikeOtherAI/other.git)" = git@github.com:UnlikeOtherAI/other.git

  test "$GIT_CONFIG_KEY_4" = credential.helper
  test -z "$GIT_CONFIG_VALUE_4"
  test "$GIT_CONFIG_KEY_5" = http.https://github.com/.extraheader
  test -z "$GIT_CONFIG_VALUE_5"
' sh "$tmp/repo" "$askpass_path"

test ! -e "$(cat "$askpass_path")"

# A missing token stops the install with a message that names it.
for missing in DEEP_AGENT_READ_TOKEN REMEMBER_READ_TOKEN; do
  if env DEEP_AGENT_READ_TOKEN=deep-sentinel REMEMBER_READ_TOKEN=remember-sentinel "$missing=" \
    scripts/with-private-package-tokens.sh true 2> "$tmp/stderr"; then
    exit 1
  fi
  grep -F "Set $missing" "$tmp/stderr" >/dev/null
done
