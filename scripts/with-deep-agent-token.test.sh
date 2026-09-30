#!/usr/bin/env sh
set -eu

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
askpass_path="$tmp/askpass-path"
credential="$tmp/credential"

GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='http.https://github.com/.extraheader' GIT_CONFIG_VALUE_0='AUTHORIZATION: bearer inherited' \
DEEP_AGENT_READ_TOKEN=sentinel scripts/with-deep-agent-token.sh sh -c '
  set -eu
  cd /tmp
  printf %s "$GIT_ASKPASS" > "$1"
  printf "protocol=https\\nhost=github.com\\nusername=x-access-token\\n\\n" | git credential fill > "$2"
  "$GIT_ASKPASS" "Username for '\''https://github.com'\'':" > "$3" 2>/dev/null && exit 1
  test ! -s "$3"
  "$GIT_ASKPASS" "Password for '\''https://x-access-token@evil.example'\'':" > "$3" 2>/dev/null && exit 1
  test ! -s "$3"
  test "$GIT_CONFIG_KEY_2" = credential.helper
  test -z "$GIT_CONFIG_VALUE_2"
  test "$GIT_CONFIG_KEY_3" = http.https://github.com/.extraheader
  test -z "$GIT_CONFIG_VALUE_3"
  test "$GIT_CONFIG_COUNT" = 6
  git init -q "$4"
  cd "$4"
  git remote add deep ssh://git@github.com/UnlikeOtherAI/deep.agent.git
  git remote add remember ssh://git@github.com/UnlikeOtherAI/remember.ninja.git
  git remote add remember-scp git@github.com:UnlikeOtherAI/remember.ninja.git
  git remote add unrelated ssh://git@github.com/UnlikeOtherAI/another-repository.git
  test "$(git remote get-url deep)" = https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git
  test "$(git remote get-url remember)" = https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git
  test "$(git remote get-url remember-scp)" = https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git
  test "$(git remote get-url unrelated)" = ssh://git@github.com/UnlikeOtherAI/another-repository.git
' sh "$askpass_path" "$credential" "$tmp/rejected" "$tmp/repository"

grep -Fx 'password=sentinel' "$credential" >/dev/null
test ! -e "$(cat "$askpass_path")"
