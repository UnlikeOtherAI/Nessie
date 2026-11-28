# Local code search with Gortex

Run these commands in the Nessie checkout you keep on this machine. The installer verifies the pinned SHA-256 digest before extracting the binary. The tracking command registers the checkout with the local daemon and waits for its first index. [Gortex v0.64.11](https://github.com/zzet/gortex/releases/tag/v0.64.11)

```sh
node scripts/gortex.mjs install
node scripts/gortex.mjs track . --wait --wait-timeout 0
node scripts/gortex.mjs version
```

Start a new agent session from the repository root after setup. Claude Code may ask you to approve the project server named `gortex` on first use. The project MCP configurations for Codex and Claude advertise symbol search and source retrieval at startup. Discover further graph tools through `tools_search`, for example with `select:find_clones`. Search for a function by name with `fields="id,name"` and `format="json"`. Pass the matching ID to `get_symbol_source` with `context_lines=0` and `format="gcx"`. For an occasional shell lookup, run `node scripts/gortex.mjs query symbol inspectBankSource`. Gortex keeps the graph on the development machine. Its ordinary symbol index runs without an LLM account.

File watching keeps the index current as you edit. Check indexing progress with `node scripts/gortex.mjs daemon status`. Add `--as-worktree` to `track` for an independent index of a linked checkout. The benchmark used this option. Before deleting an independently indexed worktree, run `node scripts/gortex.mjs untrack .` in it. Nessie checkouts on the same machine share the pinned executable under `~/.gortex/bin/nessie`. To use a checkout-local cache, set `NESSIE_GORTEX_CACHE` to the absolute path of its ignored `.gortex-tools` directory before installing and running the tool.

## Reproduce the token comparison

The benchmark asks for nine complete TypeScript function definitions across Finance, the worker and the runtime. It runs the same names against the same checkout through two tools. Ripgrep first locates the declaration. Gortex searches for up to three candidates and retrieves the first exact-name symbol. Search uses the sparse JSON result and source reads use Gortex’s compact GCX format by default. The benchmark waits for a queryable index, then counts retrieval tokens and checks the returned implementation against the source on disk. All nine lookups share one MCP session. Each starts with the symbol name and reads its own source, including when another query has visited the same file. A missing or incomplete result counts as a miss and incurs the 40-line lookup cost in the fallback total.

With `rg` on PATH, install `tiktoken==0.12.0` in a Python environment and run the following command. `o200k_base` measures the decoded tool-response text. The benchmark reports the MCP tool schemas and server instructions separately. An agent’s bill also depends on its tool-call arguments, conversation history, reasoning, generated answers and caching.

```sh
python scripts/bench-gortex.py --output .artifacts/gortex-gcx.json
python scripts/bench-gortex.py --source-format json --output .artifacts/gortex-json.json
```

The three ripgrep baselines read the defining file, consecutive 40-line excerpts starting at the declaration, or precisely the function body. The last models a reader who knows the exact ending line. Each count includes the initial declaration search. Gortex’s count includes both the symbol search and source response. Full definitions must match, ignoring indentation, line-number prefixes and the TypeScript export modifier.

## Results on Nessie

On Maxis, a 1,696-file index from revision `293dce0c6a` returned all nine complete definitions. Gortex with compact source used 5,669 output tokens. Locating each definition with ripgrep and reading the whole file used 17,694. Reading from the declaration in 40-line chunks used 5,623. Gortex saved 68.0% against the whole-file approach and used 46 more tokens than the targeted reads.

| Retrieval method | Output tokens for nine lookups |
| --- | ---: |
| Ripgrep and full files | 17,694 |
| Ripgrep and 40-line reads | 5,623 |
| Ripgrep with the ending lines supplied | 4,280 |
| Gortex with GCX source | 5,669 |
| Gortex with JSON source | 6,341 |

The configured MCP server advertised 2,819 tokens of tool definitions and 905 tokens of instructions. A client that includes both in full pays that context cost at startup. These measurements cover known-name source lookups. They do not measure billed tokens across entire coding sessions.
