# Scoped Git package preparation

A frozen `pnpm install --ignore-scripts` fetches the lock-pinned public Git
packages without generating their declared runtime/declaration exports. Do not
enable every lifecycle script to repair those exports. pnpm 10.22's nested Git
preparation can run unrelated root/native hooks despite consumer settings.

After the script-disabled frozen install, run:

```sh
node --test scripts/private-git-package-build.test.mjs scripts/available-memory.test.mjs
node scripts/prepare-private-git-packages.mjs
```

The second command requires at least 10 GiB of available RAM before each
compilation. Available means what the operating system can hand to a new
process (`scripts/available-memory.mjs`): on macOS that is the free, inactive,
speculative and purgeable pages from `vm_stat`, and on Linux `MemAvailable`.
`os.freemem()` alone counts only unused pages, which on a macOS machine that
has run for a while is near zero, so the check could never pass there.
It prepares only `@deep/identity`, `@deep/memory`, `@deep/agent` and
`@remember-ninja/learning`, in dependency order. It uses the installed Nessie
TypeScript 5.9.3 compiler and the pinned repositories' audited compiler-only
Node entrypoints, with a 5 GiB heap limit. No pnpm lifecycle, pack hook, upstream
root script, native build, provider or vault operation runs. Git fetches public commits
over HTTPS without credentials or global configuration changes.

`scripts/private-git-package-recipes.mjs` binds each repository, commit, package
path, build-wrapper Git blob and shared compiler configuration. A changed lock
pin or build input requires a new source audit and recipe update. The command
verifies the installed package manifest and entire source inventory against
that immutable source before compiling. Windows Git's exact LF-to-CRLF checkout
conversion is allowed and recorded per file; compilation uses original Git
bytes. Other source differences, links, changed manifests and unaudited wrappers
fail before output is written.
Every producer Git invocation disables replacement objects; a populated
`refs/replace` cache cannot substitute source, compiler inputs or lock metadata
while retaining the pinned commit's name. No global Git configuration changes.

The learning recipe follows the consumer pin `ad037a89`. Its compiler wrapper
blob remains `3dd3e7d1b0013a2f17f6435345906a178191f63d`; the newer package adds
the service-token contract. The audited compiler entrypoint and its isolated
build procedure are unchanged. Preparation verifies the complete source
inventory against this newer immutable commit before compiling.

Bare Git objects and isolated producer directories stay under this worktree's
ignored `.artifacts/private-package-preparation` and `.artifacts/private-git-builds`.
Only the selected sources, compiler configuration, package manifest and audited
wrapper are materialized. The producer resolves dependencies from this
worktree's frozen installation, including each package's nested dependencies.
It neither consumes sibling outputs nor changes dependency identity/lockfiles.

A standalone package (learning) is its own build root, where only one
`node_modules` fits. When the package nests dependencies, that one is theirs and
the compiler is found in the installation above the build root. Learning nests
Zod 4 beside the root's Zod 3; compiled against the root's, its
`toJSONSchema` calls do not type-check.

The agent producer also needs its real dev-only `@types/html-to-text@9.0.4`,
which the consumer lock does not install. Preparation reads that dependency from
the exact agent producer's committed lock, verifies its pinned SHA-512 registry
archive, and admits only its declaration/license/manifest inventory with no
scripts or transitive dependencies. It stays in `.artifacts/private-git-build-tools`
and joins only the isolated producer's normal package-resolution tree. The
upstream compiler settings remain unchanged. Its own receipt records the
producer lock, registry integrity and extracted hashes.

Each successful producer records `preparation.json`: repository/commit/tree,
lock and manifest SHA-256, Node/compiler versions, original and installed source
hashes, checkout conversions and every emitted output hash. Its generated `dist`
is placed in this worktree's matching installed package and checked again.
Earlier output is preserved beside that receipt as `previous-dist`. These are
local generated outputs, not committed or distributed binaries. A fresh install
may remove them; rerun the same preparation command afterward.

The root-script canaries use synthetic bare Git objects and the real compiler.
They verify usable runtime/declarations, repeatable output, preserved earlier
output, disabled unrelated root/native/package/dependency hooks, exact checkout
conversion, and refusal of source/manifest/pin/wrapper/path changes. They do not
replace any registered package gate or database test.

## Verification checkpoint

On Maxis, from private base `4dff3f83d57c1c1c14b5b7b70af05c6609801bfd`
and public executor `f57a43dc9564b04ccd4d2a254c474773aaee875e`, Node 24.19.0,
pnpm 10.22.0 and TypeScript 5.9.3 produced 16 identity, 16 memory, 180 agent
and 30 learning output files. All four source pins are recorded in the recipes.
The declaration-only archive SHA-256 is
`9f55a0a7144ddcd3448dee1a8e15f7dd6fe26c00e78af8f65665f61d0f5e611f`.
The initial tooling canaries passed six checks with zero skips. Scoped ESLint
and this guide's Markdown lint passed. Authority/database/API checks are
separate from this preparation checkpoint. No provider, vault, browser,
install or native build was exercised.

The replacement-object correction passed eight tooling checks with zero skips.
Its synthetic populated-cache fixture changes default Git reads to another
commit's source, while preparation still compiles the pinned original, emits
its runtime value and records the original tree/source hashes. A separate fresh
bare-cache fixture verifies exact-object fetch without creating a checkout.
