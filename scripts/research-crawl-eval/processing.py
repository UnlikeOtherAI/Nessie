"""Offline processing comparison: identical fixture bytes, no network or browser."""

import argparse
import json
from pathlib import Path
import statistics
import time

from corpus import FIXTURES
from quality import score


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--repeats", type=int, default=30)
    args = parser.parse_args()
    import tiktoken
    from crawl4ai.content_scraping_strategy import LXMLWebScrapingStrategy
    from crawl4ai.content_filter_strategy_lxml import PruningContentFilterLXML
    from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator
    from scrapling.engines.toolbelt.custom import Response
    from scrapling.core.utils import log

    log.setLevel("ERROR")
    encoding = tiktoken.get_encoding("cl100k_base")
    scraper = LXMLWebScrapingStrategy()
    generators = {"crawl4ai-raw": DefaultMarkdownGenerator(),
                  "crawl4ai-pruned": DefaultMarkdownGenerator(content_filter=PruningContentFilterLXML())}
    rows = []
    for case in FIXTURES:
        if case.ready or case.status != 200:
            continue  # No claim that an offline parser executes JavaScript.
        for engine in ("scrapling-http", "crawl4ai-raw", "crawl4ai-pruned"):
            elapsed = []
            cpu = []
            text = ""
            for repeat in range(args.repeats + 1):
                started, cpu_started = time.perf_counter(), time.process_time()
                if engine == "scrapling-http":
                    page = Response(url="https://fixture.invalid" + case.path, content=case.html,
                                    status=200, reason="OK", cookies={}, headers={}, request_headers={})
                    text = page.markdown()
                else:
                    cleaned = scraper.scrap("https://fixture.invalid" + case.path, case.html)
                    result = generators[engine].generate_markdown(cleaned.cleaned_html,
                                                                  base_url="https://fixture.invalid")
                    text = result.fit_markdown if engine == "crawl4ai-pruned" else result.raw_markdown
                wall_time, cpu_time = time.perf_counter() - started, time.process_time() - cpu_started
                if repeat:  # Warm-up is not part of parser timing.
                    elapsed.append(wall_time)
                    cpu.append(cpu_time)
            rows.append({"case": case.name, "engine": engine,
                         "median_processing_seconds": statistics.median(elapsed),
                         "median_processing_cpu_seconds": statistics.median(cpu),
                         "mean_processing_cpu_seconds": sum(cpu) / len(cpu),
                         "total_processing_cpu_seconds": sum(cpu),
                         **score(text, case, encoding)})
    args.output.write_text(json.dumps({"repeats": args.repeats, "rows": rows}, indent=2), encoding="utf-8")
    print(f"Saved {len(rows)} processing measurements to {args.output}")


if __name__ == "__main__":
    main()
