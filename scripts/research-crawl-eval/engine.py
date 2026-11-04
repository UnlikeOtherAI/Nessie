"""One serial, long-lived engine per child; no LLM extraction or paid services."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from importlib.metadata import version
import json
from pathlib import Path
import sys
import time


def emit(value):
    print("EVAL_RESULT " + json.dumps(value, ensure_ascii=False), flush=True)


def scrapling_extract(page):
    # Use the supported markdown API when present in the pinned distribution.
    # Fail visibly rather than silently replacing it with a different extractor.
    return page.markdown()


async def run(payload):
    name = payload["engine"]
    pruned = name in ("crawl4ai-pruned", "crawl4ai-http-pruned")
    started = time.perf_counter()
    if name.startswith("crawl4ai"):
        from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig
        from crawl4ai.content_filter_strategy_lxml import PruningContentFilterLXML
        from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator

        if name == "crawl4ai-http-pruned":
            from crawl4ai import HTTPCrawlerConfig
            from crawl4ai.async_crawler_strategy import AsyncHTTPCrawlerStrategy
            crawler = AsyncWebCrawler(crawler_strategy=AsyncHTTPCrawlerStrategy(
                browser_config=HTTPCrawlerConfig(method="GET", verify_ssl=True, follow_redirects=True)))
        else:
            crawler = AsyncWebCrawler(config=BrowserConfig(headless=True, verbose=False, text_mode=True))
        await crawler.start()
        library_version = version("crawl4ai")
    else:
        from scrapling.fetchers import FetcherSession, StealthySession

        executor = ThreadPoolExecutor(max_workers=1)
        loop = asyncio.get_running_loop()
        async def in_thread(function):
            return await loop.run_in_executor(executor, function)

        if name.startswith("scrapling-http"):
            manager = FetcherSession()
        else:
            manager = StealthySession(headless=True, timeout=20000, disable_resources=True)
        session = await in_thread(manager.__enter__)
        library_version = version("scrapling")
        if name == "scrapling-http-pruned":
            from crawl4ai.content_scraping_strategy import LXMLWebScrapingStrategy
            from crawl4ai.content_filter_strategy_lxml import PruningContentFilterLXML
            from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator
            scraper = LXMLWebScrapingStrategy()
            generator = DefaultMarkdownGenerator(content_filter=PruningContentFilterLXML())
    emit({"kind": "startup", "engine": name, "seconds": time.perf_counter() - started,
          "version": library_version})
    try:
        for index, trial in enumerate(payload["trials"]):
            emit({"kind": "begin", "index": index})
            started = time.perf_counter()
            row = {"kind": "trial", "engine": name, **trial}
            try:
                if name.startswith("crawl4ai"):
                    config = CrawlerRunConfig(
                        cache_mode=CacheMode.BYPASS, page_timeout=20000,
                        wait_for=f"css:{trial['ready']}" if trial.get("ready") and name != "crawl4ai-http-pruned" else None,
                        markdown_generator=DefaultMarkdownGenerator(
                            content_filter=PruningContentFilterLXML()
                        ) if pruned else None,
                        verbose=False,
                    )
                    page = await crawler.arun(trial["url"], config=config)
                    markdown = page.markdown
                    text = ((markdown.fit_markdown if pruned else markdown.raw_markdown)
                            if markdown else "")
                    status, final_url, html = page.status_code, page.url, page.html or ""
                    error = page.error_message if not page.success else None
                else:
                    if name.startswith("scrapling-http"):
                        page = await in_thread(lambda: session.get(trial["url"], timeout=20, retries=0))
                    else:
                        options = {"wait_selector": trial["ready"]} if trial.get("ready") else {}
                        page = await in_thread(lambda: session.fetch(trial["url"], **options))
                    status, final_url, html = page.status, page.url, page.html_content
                    if name == "scrapling-http-pruned":
                        cleaned = scraper.scrap(final_url, html)
                        text = generator.generate_markdown(cleaned.cleaned_html, base_url=final_url).fit_markdown
                    else:
                        text = await in_thread(lambda: scrapling_extract(page))
                    error = None
                row.update(status=status, final_url=final_url, text=text, html=html,
                           success=bool(status and 200 <= status < 300 and text.strip() and not error),
                           error=error)
            except Exception as error:
                row.update(success=False, text="", html="", error=f"{type(error).__name__}: {error}")
            row["seconds"] = time.perf_counter() - started
            # Full outputs stay in the ignored run directory for independent review.
            path = Path(payload["outputs"]) / f"{name}-{index:03d}.json"
            path.write_text(json.dumps(row, ensure_ascii=False), encoding="utf-8")
            emit({key: value for key, value in row.items() if key not in ("text", "html")})
    finally:
        if name.startswith("crawl4ai"):
            await crawler.close()
        else:
            await in_thread(lambda: manager.__exit__(None, None, None))
            executor.shutdown()


if __name__ == "__main__":
    asyncio.run(run(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))))
