# Outside practice on MCP tool design and skills

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

## 1. Verified facts

**MCP specification.** The latest revision is 2026-07-28, and the previous one is 2025-11-25.
- `tools/list` is paginated and now carries `ttlMs` and `cacheScope`. Servers "SHOULD" return tools in a deterministic order, and the list may vary by authorization ([tools spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools.md), [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md)).
- The revision removes the `initialize` handshake. `server/discover` replaces it, and `subscriptions/listen` replaces `listChanged` delivery (same changelog). Server instructions now travel in the `server/discover` result ([SEP-2640](https://modelcontextprotocol.io/seps/2640-skills-extension.md)).
- Tool annotations (read-only, destructive and similar hints) are untrusted unless the server is trusted. Tools support `title`, `outputSchema` and `structuredContent` (tools spec).
- Roots, Sampling and Logging are deprecated (changelog).

**Client guidance in the spec.** The official client best-practices page recommends progressive tool discovery once definitions use roughly 1–5% of the context window. It describes a three-layer pattern: search the catalogue, inspect a tool's schema, then execute. It also warns that changing the `tools` array mid-conversation breaks prompt caching, and suggests a stable `call_tool({name,args})` meta-tool ([client best practices](https://modelcontextprotocol.io/docs/2026-07-28/develop/clients/client-best-practices.md)). Your list/get/run meta-tool design already matches this pattern.

**Skills over MCP.** SEP-2640 reached Final status. It was created 2026-04-23 and is listed as an official extension at `io.modelcontextprotocol/skills`.
- Skills are served as ordinary Resources under `skill://<path>/SKILL.md`. The extension adds `skills/list` and `skills/get` methods.
- The SEP says server instructions are "practically bounded in size" and that large workflows do not fit them. Its motivation is shipping skills alongside the tools they describe ([SEP-2640](https://modelcontextprotocol.io/seps/2640-skills-extension.md)).
- Support is thin. The [extension matrix](https://modelcontextprotocol.io/extensions/client-matrix.md) shows ChatGPT, Cherry Studio, fast-agent and Microsoft Agent Framework as "Partial". The other listed clients, including Claude web, Claude Desktop, Claude Code and Cursor, have blank cells. Blank may mean not reported rather than unsupported.

**Client support by primitive**

| Client | Tools | Resources | Prompts | Source |
|---|---|---|---|---|
| Claude Code | yes | yes (`@` mentions) | yes (slash commands) | [docs](https://code.claude.com/docs/en/mcp) |
| Claude connectors (claude.ai, Desktop) | yes | listed as exposable | listed as exposable | [docs](https://claude.com/docs/connectors/building) |
| Gemini CLI | yes | yes | yes | [docs](https://geminicli.com/docs/tools/mcp-server/) |
| OpenAI Agents SDK | yes | partial | yes | [docs](https://openai.github.io/openai-agents-python/mcp/) |
| Cursor | yes | docs say yes | docs say yes | [docs](https://prod.cursor.com/docs/mcp) |
| Codex CLI | yes (allow/deny lists) | not documented | not documented | [docs](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) |
| ChatGPT connectors | yes | not documented | not documented | [docs](https://developers.openai.com/api/docs/mcp) |

- Claude's connector page names only resource subscriptions, sampling and draft capabilities as unsupported. It does not say that resources and prompts reach the model in every surface.
- Gemini CLI's docs note it was replaced by Antigravity CLI on 2026-06-18.
- Cursor forum threads from 2025 to early 2026 report prompts and `listChanged` not working in some builds ([forum](https://forum.cursor.com/t/does-cursor-support-mcp-prompt/59532)). Treat the Cursor "yes" cells as vendor claims.
- ChatGPT's connector docs describe only tools for `search`/`fetch` and say nothing about resources or prompts. I found no ChatGPT tool-count cap.

**Claude Code specifics**
- Claude Code defers MCP tools by default (tool search). With `ENABLE_TOOL_SEARCH=auto`, it switches on once definitions reach 10% of the context window.
- Only tool names and server instructions load at session start. Server instructions and upfront tool descriptions are cut at 4,096 characters. Descriptions for tools loaded through search are cut at 16,384 characters. Put key terms early.
- The docs advise server authors to write instructions that explain when to search for the server's tools "similar to how skills work" ([Claude Code MCP](https://code.claude.com/docs/en/mcp)).
- Skills served by an MCP server work in the terminal and JetBrains IDEs, and in local Desktop sessions. They do not work in `claude -p`, cloud sessions, the Agent SDK, or for Desktop connectors. They need a recent model, and Team and Enterprise plans need an admin to enable them. Limits are 100 skills per server, 100 KB per file and 400 KB per skill (same page).

**Anthropic Agent Skills**
- Only `name` (up to 64 characters) and `description` (up to 1,024 characters) are always loaded, at about 100 tokens per skill. The body loads on trigger and should stay under 500 lines or about 5k tokens. Reference files load on demand and should be one level deep ([overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview), [best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)).
- Pairing with MCP: skills should reference tools by fully qualified `ServerName:tool_name`. The documented architecture shows skills and MCP servers equipped side by side. The MCP client guide says a skill file can declare the servers it needs.

**Large catalogues**
- Anthropic's tool-search docs say selection degrades past 30–50 tools. They recommend keeping 3–5 tools undeferred ([tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool), [engineering post](https://anthropic.com/engineering/advanced-tool-use)).
- Cursor staff have said only the first 40 MCP tools are sent to the agent ([forum](https://forum.cursor.com/t/tools-limited-to-40-total/67976)). These are 2025 forum posts and the cap may have changed.
- The MCP docs name OpenAI's and Anthropic's native tool search as options. OpenAI's tool-search guide is at developers.openai.com/api/docs/guides/tools-tool-search. I did not fetch it.

**Descriptions**
- Anthropic: write descriptions "as if explaining the tool to a new hire", use unambiguous parameter names, and consolidate into "a few thoughtful tools" rather than wrapping every endpoint ([Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents), 2025-09-11).
- OpenAI Apps SDK: start with "Use this when…", name cases the tool should not handle, describe each parameter with examples and allowed values, and set annotation hints accurately. Test with direct, indirect and negative prompts, and fix negative-prompt precision first ([metadata guide](https://developers.openai.com/apps-sdk/guides/optimize-metadata)).

**`search`/`fetch` convention.** OpenAI requires two read-only tools for deep-research and company-knowledge connectors.
- `search(query)` returns `results[{id, title, url}]`. `fetch(id)` returns `{id, title, text, url, metadata?}`. Citations need a non-empty `url` ([OpenAI MCP docs](https://developers.openai.com/api/docs/mcp)).
- The same docs say write tools need approval and ChatGPT asks for manual confirmation before writes.

**Object-shaped designs**
- Palantir's Ontology MCP exposes each action type as its own tool. An object type is reachable through a SQL tool in the sample architecture. The exact tool layout varies per application ([sample architecture](https://palantir.com/docs/foundry/ontology-mcp/sample-architecture/), [tools page](https://palantir.com/docs/foundry/ontology-mcp/mcp-tools-and-agent-configuration/)). Palantir advises giving the agent per-action guidance, such as how to obtain a required ID.
- NVIDIA Auto Ontology's README lists nine read-only tools: `check_readiness`, `search_terms`, `get_term`, `get_term_columns`, `get_term_sql_attributes`, `get_sql_attribute`, `describe_table`, `check_answerable` and `ask_question`. It says nothing about "87 operations", an allow-list or handshake instructions ([README](https://raw.githubusercontent.com/NVIDIA/auto-ontology/HEAD/README.md)). A secondary source says the server declares sequencing instructions so models run the checks before `ask_question` ([aiwiki](https://aiwiki.ai/wiki/nvidia_auto_ontology)). I could not confirm that from NVIDIA.

## 2. Vendor claims and unverified items

- **Tool search accuracy.** Anthropic reports Opus 4 going from 49% to 74% and Opus 4.5 from 79.5% to 88.1% on its own MCP evaluations. These are internal numbers, not independent benchmarks.
- **RAG-MCP** ([arXiv 2505.03275](https://arxiv.org/abs/2505.03275)). The abstract reports selection accuracy of 43.13% against 13.62% for the baseline, and over 50% fewer prompt tokens. The scaling figures (85% at 5 tools falling to 45% at 20) come from a secondary overview. I could not check them against the paper. The task was web search.
- **Skills-over-MCP in ChatGPT.** The matrix links "Partial" support, but the OpenAI page I fetched had no skills section. Treat it as unconfirmed.
- **The 87-operation figure** was not found. Only the nine-tool count is verified.
- **Codex CLI and ChatGPT resources and prompts.** Neither is documented, so I treat them as unsupported for planning.

## Implications

**Skills as tools, resources or prompts.** Serve them as tools first. Resources and prompts cannot be assumed to reach the model in every client you care about. ChatGPT and Codex CLI document no resource or prompt support. Claude connectors list resources and prompts as exposable, but Claude Code's skills-over-MCP loading excludes Desktop connectors. Your clients already work through three meta tools, so a skill as `section_skill_get(section)` works everywhere.

Also publish the same markdown as `skill://<section>/SKILL.md` resources, and declare the Skills extension. That costs little and lets Claude Code in a terminal load them natively, with an approval step. Prompts are a poor fit. They are user-invoked templates and their client support is uneven. Skip them except as optional slash-command shortcuts.

**Curate the catalogue.** Yes. With 573 tools behind list/get/run, per-call cost is already low. What remains is selection quality.
- Merge near-duplicate tools and drop internal ones. Anthropic advises a few workflow-level tools over endpoint wrappers.
- Keep tool names in the form `section.verb_object`. Start descriptions with "Use when…" and add "Not for…" lines. Put discriminating words first, because Claude Code truncates at 4,096 or 16,384 characters.
- Set annotations accurately (read-only, destructive). They drive approval prompts.
- Build an eval set of direct, indirect and negative prompts. Measure the catalogue before and after.

**Hybrid design: few generic reads plus section skills**
1. **Instructions:** a short server-instructions block (well under 4 KB) with the 17 sections as one line each, plus the rule "read the section skill before using its tools."
2. **Generic reads:** `search(query)` and `fetch(id)` following OpenAI's schema, covering projects, documents and tickets. Results carry `id`, `title` and `url`, so ChatGPT deep research works and citations resolve. Keep them read-only.
3. **Meta tools:** list sections, then get a section's schemas, then run by name. Add the skill to the get-section response (or a sibling tool), so the agent receives guidance and schemas together.
4. **Section skills:** one per section, with a short description, a body under 500 lines, and one-level reference files for object kinds, relations, workflows and authority rules. Reference tools by fully qualified name. Keep stable ordering to protect prompt caching.
5. **Writes:** specific named tools behind the run-by-name tool, with annotations. Palantir-style action tools make sense here because writes have distinct arguments and authority rules.

The generic search/fetch pair covers finding things. Section skills cover knowing what to do. Specific tools cover acting.

Test the whole arrangement with the eval set. Run it with and without skills, because Anthropic's own advice is to write skills against observed failures.
