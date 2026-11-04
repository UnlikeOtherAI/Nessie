"""Content-retention measurements, independent of fetchers and inference."""

import hashlib
import re
import string
import unicodedata


def normalized(text):
    # CommonMark escapes change presentation, not the underlying evidence.
    # Keep the original Markdown for byte/token/hash metrics.
    text = re.sub(r"\\([" + re.escape(string.punctuation) + r"])", r"\1", text)
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def score(text, case, encoding):
    value = normalized(text)
    found = [fact for fact in case.facts if normalized(fact) in value]
    noise = [fact for fact in case.noise if normalized(fact) in value]
    lines = [normalized(line) for line in text.splitlines() if line.strip()]
    return {
        "facts_found": len(found), "facts_total": len(case.facts),
        "missing_facts": [fact for fact in case.facts if fact not in found],
        "noise_found": len(noise), "noise_total": len(case.noise),
        "duplicate_line_fraction": (1 - len(set(lines)) / len(lines)) if lines else 0,
        "chars": len(text), "utf8_bytes": len(text.encode("utf-8")),
        "tokens_cl100k": len(encoding.encode(text, disallowed_special=())),
        "content_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "facts_in_first_4000_chars": sum(normalized(fact) in normalized(text[:3999]) for fact in case.facts),
        "facts_in_first_6000_chars": sum(normalized(fact) in normalized(text[:5999]) for fact in case.facts),
    }
