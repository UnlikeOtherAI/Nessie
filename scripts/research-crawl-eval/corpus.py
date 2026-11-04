"""Public, credential-free research corpus; fixture facts are independently authored."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    name: str
    path: str
    facts: tuple[str, ...]
    html: str = ""
    noise: tuple[str, ...] = ()
    ready: str | None = None
    status: int = 200


def document(body, *, title="Research specimen", chrome=True):
    noise = " ".join(f"NAVIGATION_NOISE_{i:02d}" for i in range(60))
    navigation = f"<nav>{noise}</nav>" if chrome else ""
    return (
        f'<!doctype html><html><head><meta charset="utf-8"><title>{title}</title></head>'
        f'<body>{navigation}<main>{body}</main>'
        '<footer>FOOTER_NOISE Cookie preferences Subscribe to our newsletter</footer></body></html>'
    )


NOISE = tuple(f"NAVIGATION_NOISE_{i:02d}" for i in range(60)) + ("FOOTER_NOISE",)

FIXTURES = (
    Case("article", "/article", ("Lactobacillus plantarum", "18–22 °C", "72 hours", "pH 4.2"),
         document("<article><h1>Controlled vegetable fermentation</h1><p>The culture is "
                  "Lactobacillus plantarum. Hold at 18–22 °C for 72 hours. "
                  "The measured endpoint is pH 4.2.</p></article>"), NOISE),
    Case("table", "/table", ("Culture A", "2.5%", "48 hours", "Culture B", "1.8%", "96 hours"),
         document("<h1>Fermentation trial results</h1><table><thead><tr><th>Culture</th>"
                  "<th>Salt</th><th>Duration</th></tr></thead><tbody><tr><td>Culture A</td>"
                  "<td>2.5%</td><td>48 hours</td></tr><tr><td>Culture B</td><td>1.8%</td>"
                  "<td>96 hours</td></tr></tbody></table>"), NOISE),
    Case("czech", "/czech", ("Mléčné kvašení", "Řeřicha", "České Budějovice", "19 °C"),
         document("<article><h1>Mléčné kvašení</h1><p>Řeřicha pochází z lokality "
                  "České Budějovice. Teplota pokusu byla 19 °C.</p></article>"), NOISE),
    Case("code", "/code", ("async def gather_sources", "await crawler.arun", "max_pages=3"),
         document("<article><h1>Crawler API example</h1><pre><code>async def gather_sources(url):\n"
                  "    return await crawler.arun(url, max_pages=3)\n</code></pre></article>"), NOISE),
    Case("links", "/links", ("Primary study", "Replication dataset", "/study?trial=42", "/dataset.csv"),
         document('<article><h1>Evidence sources</h1><p><a href="/study?trial=42">Primary study</a>'
                  '</p><p><a href="/dataset.csv">Replication dataset</a></p></article>'), NOISE),
    Case("dynamic", "/dynamic", ("Dynamic trial 73", "37.8 milligrams", "2026-11-04"),
         document('<div id="mount">Loading trial</div><script>setTimeout(() => {'
                  'document.getElementById("mount").innerHTML = \'<article id="ready">'
                  '<h1>Dynamic trial 73</h1><p>Measured yield: 37.8 milligrams on 2026-11-04.</p>'
                  '</article>\'; }, 250);</script>'), NOISE, "#ready"),
    Case("long", "/long", ("HEAD_EVIDENCE_201", "MIDDLE_EVIDENCE_202", "TAIL_EVIDENCE_203"),
         document("<article><h1>HEAD_EVIDENCE_201</h1>"
                  + "<p>Control sample observation with traceable laboratory measurements.</p>" * 180
                  + "<h2>MIDDLE_EVIDENCE_202</h2>"
                  + "<p>Replicated sample observation with traceable laboratory measurements.</p>" * 180
                  + "<p>TAIL_EVIDENCE_203</p></article>"), NOISE),
    Case("hidden", "/hidden", ("Visible research finding", "42 samples"),
         document('<article><h1>Visible research finding</h1><p>42 samples.</p></article>'
                  '<div hidden>HIDDEN_NOISE</div><script>const x="SCRIPT_NOISE";</script>'
                  '<style>.STYLE_NOISE { color: red; }</style>'),
         NOISE + ("HIDDEN_NOISE", "SCRIPT_NOISE", "STYLE_NOISE")),
    Case("not-found", "/not-found", (), document("<h1>No research here</h1>"), (), None, 404),
)

# Facts are literal, predeclared checks, not an LLM judging its own extraction.
# Live pages may change. A fact miss must be inspected against the saved source.
LIVE = (
    Case("quotes-static", "https://quotes.toscrape.com/",
         ("Albert Einstein", "Jane Austen", "J.K. Rowling", "Marilyn Monroe", "Thomas A. Edison"),
         ready=".quote"),
    Case("quotes-javascript", "https://quotes.toscrape.com/js/",
         ("Albert Einstein", "Jane Austen", "J.K. Rowling", "Marilyn Monroe", "Thomas A. Edison"),
         ready=".quote"),
    Case("book-product", "https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html",
         ("A Light in the Attic", "51.77", "a897fe39b1053632", "In stock", "Shel Silverstein")),
    Case("python-reference", "https://docs.python.org/3/library/asyncio-task.html",
         ("asyncio.create_task", "asyncio.gather", "asyncio.TaskGroup", "CancelledError", "asyncio.shield")),
    Case("mdn-reference", "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map",
         ("map()", "callbackFn", "thisArg", "sparse", "parseInt")),
    Case("wikipedia-en", "https://en.wikipedia.org/wiki/Fermentation_in_food_processing",
         ("lactic acid", "ethanol", "yeast", "kimchi", "sauerkraut")),
    Case("wikipedia-cs", "https://cs.wikipedia.org/wiki/Kva%C5%A1en%C3%AD",
         ("kvašení", "fermentace", "ethanol", "kyseliny")),
)
