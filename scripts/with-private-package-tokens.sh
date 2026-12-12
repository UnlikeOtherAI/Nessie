#!/usr/bin/env sh
set -eu

# Runs one command (the install) with read access to the private repositories
# Nessie pins as Git dependencies, each through its own fine-grained
# Contents:Read token. A token is answered only for its own repository's path
# (credential.useHttpPath), so neither ever reaches the other repository or any
# other host. See docs/standards/build-and-release.md#private-git-dependencies.
: "${DEEP_AGENT_READ_TOKEN:?Set DEEP_AGENT_READ_TOKEN (fine-grained Contents:Read on UnlikeOtherAI/deep.agent) for the install command.}"
: "${REMEMBER_READ_TOKEN:?Set REMEMBER_READ_TOKEN (fine-grained Contents:Read on UnlikeOtherAI/remember.ninja) for the install command. CI reads it from the REMEMBER_READ_TOKEN repository secret.}"

token_dir="$(mktemp -d)"
trap 'rm -rf "$token_dir"' EXIT
askpass="$token_dir/askpass"
printf '%s\n' '#!/usr/bin/env sh' \
  'case "$1" in' \
  '  "Username for '\''https://github.com/UnlikeOtherAI/"*) printf %s x-access-token ;;' \
  '  "Password for '\''https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git'\'': ") printf %s "$DEEP_AGENT_READ_TOKEN" ;;' \
  '  "Password for '\''https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git'\'': ") printf %s "$REMEMBER_READ_TOKEN" ;;' \
  '  *) exit 1 ;;' \
  'esac' > "$askpass"
chmod 700 "$askpass"

LC_ALL=C LANG=C GIT_ASKPASS="$askpass" GIT_TERMINAL_PROMPT=0 \
GIT_CONFIG_COUNT=7 \
GIT_CONFIG_KEY_0='url.https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git.insteadOf' \
GIT_CONFIG_VALUE_0='ssh://git@github.com/UnlikeOtherAI/deep.agent.git' \
GIT_CONFIG_KEY_1='url.https://x-access-token@github.com/UnlikeOtherAI/deep.agent.git.insteadOf' \
GIT_CONFIG_VALUE_1='git@github.com:UnlikeOtherAI/deep.agent.git' \
GIT_CONFIG_KEY_2='url.https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git.insteadOf' \
GIT_CONFIG_VALUE_2='ssh://git@github.com/UnlikeOtherAI/remember.ninja.git' \
GIT_CONFIG_KEY_3='url.https://x-access-token@github.com/UnlikeOtherAI/remember.ninja.git.insteadOf' \
GIT_CONFIG_VALUE_3='git@github.com:UnlikeOtherAI/remember.ninja.git' \
GIT_CONFIG_KEY_4='credential.helper' GIT_CONFIG_VALUE_4='' \
GIT_CONFIG_KEY_5='http.https://github.com/.extraheader' GIT_CONFIG_VALUE_5='' \
GIT_CONFIG_KEY_6='credential.useHttpPath' GIT_CONFIG_VALUE_6='true' \
"$@"
