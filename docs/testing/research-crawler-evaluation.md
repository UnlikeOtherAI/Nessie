# Research retrieval: Crawl4AI and Scrapling

The [4 November findings](research-crawler-evaluation/2026-11-04/findings.md)
record six configurations, 288 attempts and the recommended unified reader.

## Proposed product contract

Expose one agent operation, `web_read`, for a page, an explicit list of URLs,
or a bounded site crawl. Keep crawler libraries behind that operation. Agents
choose the research scope; they do not choose a Python package. This is a
proposal, not a shipped tool or an installed production connector.

The owning surface is the existing agent Web capability (`web` category). Its doorway
is the agent's tool catalog and operation help. Connection setup stays in Apps;
use the existing connection and permission controls. No new research settings
page is needed. The implementation must consolidate existing `web_fetch` and
crawler operations rather than advertise three competing page readers.

Suggested input:

```json
{
  "urls": ["https://example.org/research"],
  "scope": "page",
  "maxPages": 1,
  "maxDepth": 0,
  "render": "auto"
}
```

- `page` reads the supplied URLs. `site` discovers and follows same-site links
  within explicit page, depth, byte and time budgets. Never interpret “whole
  website” as an unlimited crawl. Keep external links as citations; follow
  them only when explicitly requested.
- `auto` is a server routing policy to evaluate: try HTTP extraction first,
  then allow at most one browser escalation for an empty or incomplete render.
  Preserve an explicit `always` browser mode and `never` HTTP mode. A short
  article alone is not evidence that JavaScript rendering is required. The
  caller must see which path ran, its cost and its completeness limits.
- Return main-content Markdown by default: headings, paragraphs, lists,
  tables, code and citation links. Remove scripts, styling, navigation,
  repeated footers, cookie controls and hidden elements. “Clean” must not mean
  deleting short facts, table cells, code or the end of a long article.
- Every page carries requested/final URL, title, fetch time, HTTP status,
  content hash, engine/version, elapsed time and truncation/partial/error
  status. Include per-page failures in multi-page results. A challenge page,
  login page or HTTP 200 with no useful content is not successful research.
- Store the complete cleaned result with current team/run access controls;
  return a bounded preview and an opaque continuation handle for later
  sections. Do not repeatedly insert a site's full text into model context.
  The continuation uses the same operation and remains subject to revocation.
  Reuse the existing tool-original evidence retention and authorized readback;
  do not create a parallel document or evidence store for crawler output.
- Reuse sessions inside the admitted job, deduplicate canonical URLs and exact
  content, honor robots and rate limits, and record budget exhaustion. Do not
  let cookies, credentials or cached content cross teams or callers.

Research relevance remains a model decision. The current Deep Agent client can
convert a relevance query into `KeywordRelevanceScorer` inputs; do not adopt that
as Nessie's semantic routing or link-relevance policy. Use structural crawl
limits and explicit path filters, or model-selected source links. No keyword
lists or language branches should decide what a research request means.

The service must retain Nessie's current egress policy: resolve/pin validated
public destinations, revalidate redirects and browser subrequests, block
private/metadata addresses, and keep bearer credentials at the service boundary.
Web text remains untrusted evidence after cleaning; hidden-content filtering
does not make page instructions safe. Search remains a separate discovery
operation, because neither crawler supplies a web search index.

## Current reachability, inspected 4 November 2026

Nessie's builtin `web_fetch` calls `collectWebFetchResult` in
`worker/src/run/content-tools.ts`. It accepts one URL, limits the response to
512,000 bytes, uses a 15-second deadline, strips HTML with regular expressions
and caps the extracted content at 32,000 characters. Its usual tool preview is
4,000 characters (`tool-util.ts`). It does not render JavaScript or identify
article content.

The app catalog seeds `deep-agent-crawl` as a bearer-authenticated, operator-
supplied MCP endpoint. No endpoint is bundled. `buildMcpToolset` admits active,
enabled, accessible tools with usable credentials and current grants;
`mcpCatalogOperations` projects admitted operations into Connected apps.
An app catalog listing therefore does not establish an installed, approved
tool that a particular agent can call.

Deep Agent main `51049af56d6d4d29304a95b55e36a29c6ac1cf41` exports
`createCrawlerTool` and `createCrawl4AiClient` from `web-crawler.ts`. Its
`web_crawl` wrapper supports single-page and bounded best-first requests,
provenance hashes and a default 6,000-character page preview. The client prefers
`raw_markdown` over `fit_markdown` when both are returned. Nessie's pinned
`@deep/agent` adoption is the context/learning seam; that dependency alone does
not register its crawler with Nessie's runner. No signed-in production-agent
invocation or production installation is claimed by this source audit.

Keep the service boundary in [external tool integration](../external-tool-integration.md).
Do not import either Python library into the API or embedded worker. A future
unified operation should dispatch to the crawler service through that boundary
and reuse existing selected-team admission, credentials, grants and revocation.
Changing a single-page tool into a site crawler must not silently broaden an
existing grant. Version and review the changed descriptor through the existing
grant path. Before changing agent descriptors or context, measure their token
delta against the current installed tool set.

## Reproducible comparison

`scripts/research-crawl-eval/` is an opt-in maintainer experiment, never a CI,
production, browser UI or native-app dependency. It runs six modes: Crawl4AI
browser raw Markdown, Crawl4AI browser LXML-pruned Markdown, Scrapling HTTP
Markdown, Scrapling headless browser Markdown, Crawl4AI HTTP LXML-pruned
Markdown, and Scrapling HTTP fetching with Crawl4AI LXML cleaning/pruning.
It uses no model, proxy service or paid extraction. The HTTP-only
Crawl4AI mode prevents attributing the cost of a browser to library choice.
The exact direct versions are pinned in `requirements.txt`; reports also record
resolved browser-package versions, source revision, host and Python version.
The dated Windows environment is pinned in
`scripts/research-crawl-eval/requirements-maxis-20261104.txt`; use that file
instead of the shorter direct-dependency list to reproduce the recorded run.

Run on Windows Maxis with task-scoped Python, caches, browser downloads and
outputs on D:. Install requirements into a dedicated environment, install the
Playwright and Patchright Chromium revisions those packages require, then run:

```powershell
$env:PYTHONIOENCODING = 'utf-8'
$env:PLAYWRIGHT_BROWSERS_PATH = 'D:\BuildArtifacts\nessie\research-crawler-evaluation\browsers'
$python = 'D:\BuildArtifacts\nessie\research-crawler-evaluation\venv\Scripts\python.exe'
& $python scripts/research-crawl-eval/run.py --live --repeats 3 --output D:\BuildArtifacts\nessie\research-crawler-evaluation\run-01
& $python scripts/research-crawl-eval/summarize.py D:\BuildArtifacts\nessie\research-crawler-evaluation\run-01\report.json
& $python scripts/research-crawl-eval/processing.py --output D:\BuildArtifacts\nessie\research-crawler-evaluation\processing.json
& $python -m unittest discover -s scripts/research-crawl-eval -p 'test_*.py' -v
```

Omit `--live` for the controlled local corpus. The fixture server binds to an
ephemeral loopback port and shuts down at completion. That local-only allowance
is specific to the experiment, not a production crawler egress exception.
The live URLs are fixed public test, reference and encyclopedia pages. No
account sign-in, form submission, CAPTCHA solving or state-changing request is
part of this experiment. Do not configure personal browser profiles or tokens.

Each engine has one long-lived session, runs serially, disables Crawl4AI's
result cache, and receives the same seeded case/repetition order. Engine order
is seeded too. Browser modes get the same content-ready selector on the
JavaScript cases. HTTP mode is scored on those cases rather than silently
substituting a browser. Startup is recorded separately from request latency.
Both libraries receive a 20-second operation/navigation timeout; that setting
is not assumed to be a hard end-to-end deadline. The parent kills an engine
process tree after 90 seconds without progress. Record timeout overshoots in
observed latency rather than hiding them.

The separate processing run uses the identical controlled HTML bytes for all
three extraction modes, with one warm-up and 30 measured repetitions. It
measures parsing, cleanup and Markdown conversion with wall/process CPU clocks;
it excludes networking, browser rendering, tokenization and startup. JavaScript
and 404 cases are excluded from this offline processing comparison.

The controlled cases cover article boilerplate, tables, Czech Unicode, code,
source links, delayed JavaScript content, long-page evidence at three positions,
hidden content and HTTP 404. Live cases cover static/JavaScript quote lists,
a product page, Python and MDN reference pages, and English/Czech encyclopedias.
Predeclared literal facts and noise markers give repeatable extraction checks;
these are not natural-language intent detection or a semantic answer-quality
judge. Inspect any live missing fact against the saved HTML before concluding
the extractor lost it. The live sites can change.

Reports retain every attempt, complete cleaned text and HTML, content hashes,
fact recall, missing facts, noise retention, duplicates, character/UTF-8 sizes,
`cl100k_base` token counts, preview retention, latency, status and errors.
Full live outputs stay in the local run directory; only measurement summaries
belong in Git. The tokenizer is a comparison unit, not a claim about every
provider's billed tokens. RSS samples include Python and descendant browsers
at 50 ms intervals; they can miss short peaks. CPU sums positive sampled tree
counter deltas and is a lower bound, not exact CPU billing. No wire-bandwidth
measurement or concurrency/saturation benchmark is claimed.
This compares the pinned libraries, not an audited production deployment of
Crawl4AI. It measures page retrieval across a corpus; native spider scheduling,
site-discovery yield and concurrent site-crawl throughput remain unmeasured.

Judge speed and cleanliness alongside retained facts. A fast empty page or a
short output missing a table must not win. Report HTTP/text success separately
from full fact recovery; errors remain in the recall denominator. Treat 404
as an expected failure, never as extracted research. Compare cold startup,
warm fetch latency, browser memory and per-result tokens separately.

For model input price `P` per million tokens and `R` later context reads,
the approximate result-input cost is `tokens × P × R / 1,000,000`, before cache
discounts. Actual cost also includes the caller's provider/tokenizer/cache rate,
requests, retries, CPU, RAM, bandwidth and storage. The experiment spends no LLM
credits and does not establish production dollar savings without those rates.

## Adoption gate

Use measured static-page recall, JavaScript coverage, cleanup losses and
resource use to choose a default. Add Scrapling behind the unified service only
if matched tests establish useful gains. Preserve Crawl4AI until a candidate
meets the required page categories and output contract. Library marketing and
parser-only microbenchmarks are not end-to-end research evidence.

Before delivery of the unified operation, prove an installed, approved
selected-team connector appears in the actual run catalog, a fresh agent
discovers and calls the single operation, page/list/site requests return clean
source-backed results, long-result continuation works, and revocation blocks
subsequent reads. Include Czech/slang/misspelled research requests for the model
journey. Those live-agent checks are separate from this extractor benchmark.

Primary references: [Scrapling](https://github.com/D4Vinci/Scrapling),
[Crawl4AI](https://github.com/unclecode/crawl4ai), and
[Deep Agent crawler](https://github.com/UnlikeOtherAI/deep.agent/blob/51049af56d6d4d29304a95b55e36a29c6ac1cf41/packages/agent/src/web-crawler.ts).
