# Local code search with Gortex

Run these commands in the Nessie checkout you keep on this machine. The installer verifies the pinned SHA-256 digest before extracting the binary. The tracking command registers the checkout with the local daemon and waits for its first index. [Gortex v0.64.11](https://github.com/zzet/gortex/releases/tag/v0.64.11)

```sh
node scripts/gortex.mjs install
node scripts/gortex.mjs track . --wait --wait-timeout 0
node scripts/gortex.mjs version
```

Start a new agent session from the repository root after setup. Claude Code may ask you to approve the project server named `gortex` on first use. The project MCP configurations for Codex and Claude advertise symbol search and source retrieval at startup. Discover further graph tools through `tools_search`, for example with `select:find_clones`. Search for a function by name with `fields="id,name"` and `format="json"`. Pass the matching ID to `get_symbol_source` with `context_lines=0` and `format="gcx"`. For an occasional shell lookup, run `node scripts/gortex.mjs query symbol inspectBankSource`. Gortex keeps the graph on the development machine. Its ordinary symbol index runs without an LLM account.

File watching keeps the index current as you edit. Use `node scripts/gortex.mjs daemon status` in another terminal to see progress and `node scripts/gortex.mjs repos --json` to see the indexed revision. Add `--as-worktree` to `track` for an independent index of a linked checkout. The benchmark used this option. Before deleting an independently indexed worktree, run `node scripts/gortex.mjs untrack .` in it. If Gortex previews index rows for removal, review the paths and repeat with `--confirm` to remove them. Nessie checkouts on the same machine share the pinned executable under `~/.gortex/bin/nessie`. To use a checkout-local cache, set `NESSIE_GORTEX_CACHE` to the absolute path of its ignored `.gortex-tools` directory before installing and running the tool.

## Reproduce the token comparison

The benchmark asks for nine complete TypeScript function definitions across Finance, the worker and the runtime. It runs the same names against the same checkout through two tools. Ripgrep first locates the declaration. Gortex searches for up to three candidates and retrieves the first exact-name symbol. Search uses the sparse JSON result and source reads use Gortex’s compact GCX format by default. The benchmark waits for a queryable index, then counts retrieval tokens and checks the returned implementation against the source on disk. All nine lookups share one MCP session. Each starts with the symbol name and reads its own source, including when another query has visited the same file. A missing or incomplete result counts as a miss and incurs the 40-line lookup cost in the fallback total.

With `rg` on PATH, install `tiktoken==0.12.0` in a Python environment and run the following command. `o200k_base` measures the decoded tool-response text. The benchmark reports the MCP tool schemas and server instructions separately. An agent’s bill also depends on its tool-call arguments, conversation history, reasoning, generated answers and caching.

```sh
python scripts/bench-gortex.py --output .artifacts/gortex-gcx.json
python scripts/bench-gortex.py --source-format json --output .artifacts/gortex-json.json
```

The three ripgrep baselines read the defining file, consecutive 40-line excerpts starting at the declaration, or precisely the function body. The last models a reader who knows the exact ending line. Each count includes the initial declaration search. The file-reuse total charges for each distinct file only once across the nine searches. Gortex’s count includes both the symbol search and source response. Full definitions must match, ignoring indentation, line-number prefixes and the TypeScript export modifier.

## Results on Nessie

On 29 November 2026, Maxis ran the repository’s configured MCP server against checkout `0096b6e88f` with Gortex `v0.64.11`. Both compact GCX and JSON returned all nine complete definitions. The table counts what a client receives after warmup, including search results and any session notices.

| Retrieval method | Output tokens for nine lookups |
| --- | ---: |
| Ripgrep and full files on every lookup | 17,694 |
| Ripgrep with each of seven files read once | 12,503 |
| Ripgrep and 40-line reads | 5,623 |
| Ripgrep with exact ending lines supplied | 4,280 |
| Gortex with GCX source | 5,845 |
| Gortex with JSON source | 6,259 |

Gortex GCX used 67.0% fewer tokens than reading a full file on every lookup and 53.3% fewer than reading each file once. It used 3.9% more than opening targeted 40-line excerpts.

The MCP handshake advertised 2,835 tokens of tool schemas and 860 tokens of instructions. If a client includes both once, the nine GCX lookups plus setup cost 9,540 tokens. Deferred loading and caching depend on the client.

On this busy Maxis checkout, the first two-worker parse took 47 minutes 37 seconds for 26,276 files. The default daemon made complete symbols queryable about 2 hours 50 minutes after launch. Its SQLite store measured 5.2 GiB. The first queryable run, while Gortex was attaching warmup notices, used 7,876 GCX tokens for the same nine complete definitions.

After restarting from the installed executable, the daemon reopened its saved graph and reported 28,453 files, 587,081 nodes and 2,320,539 edges. All nine searches in each format then ran without warmup notices.

A separate evaluation-server run with a 6 GiB shadow budget parsed 30,501 files, including initialized submodules. Its SQLite checkpoint exhausted its retry window before it served queries. The table uses the configured daemon.

These measurements cover retrieval for known names. Measuring billed tokens or time spent on an end-to-end coding task requires data from the agent session.
