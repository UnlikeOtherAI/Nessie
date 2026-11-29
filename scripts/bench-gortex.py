"""Measure local code retrieval over Gortex MCP and ripgrep. Requires tiktoken and rg."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import sys
import time

import tiktoken


ROOT = Path(__file__).resolve().parents[1]
CASES = {
    "inspectBankSource": "api/src/services/finance-cash/bank-import.ts",
    "importBankSource": "api/src/services/finance-cash/bank-import.ts",
    "readCashReceiptOriginal": "api/src/services/finance-cash/receipts.ts",
    "scheduleBusinessDate": "api/src/services/finance-schedule/calendar.ts",
    "financeLedgerStatementCsv": "api/src/services/finance-general-ledger-statements/export.ts",
    "orderBankMatchEntries": "admin/src/facades/finance-cash/bank-model.ts",
    "bankProposalModel": "admin/src/facades/finance-cash/bank-model.ts",
    "consumeDelegationAuthority": "worker/src/run/delegation/specialist-authority.ts",
    "loadRunBillingOrigin": "packages/runtime/src/run-billing-origin.ts",
}
TOKENIZER = tiktoken.get_encoding("o200k_base")


def wire(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def tokens(text):
    return len(TOKENIZER.encode_ordinary(text))


class Session:
    def __init__(self):
        config = json.loads((ROOT / ".mcp.json").read_text(encoding="utf-8"))["mcpServers"]["gortex"]
        self.child = subprocess.Popen(
            [config["command"], *config["args"]],
            cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
        )
        self.sequence = 0

    def send(self, method, params, notification=False):
        message = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notification:
            self.sequence += 1
            message["id"] = self.sequence
        self.child.stdin.write(wire(message) + "\n")
        self.child.stdin.flush()
        if not notification:
            for line in self.child.stdout:
                reply = json.loads(line)
                if reply.get("id") == self.sequence:
                    if "error" in reply:
                        raise RuntimeError(wire(reply["error"]))
                    return reply["result"]
            raise RuntimeError("The Gortex MCP process exited before it replied.")

    def tool(self, name, arguments):
        waiting = False
        while True:
            try:
                result = self.send("tools/call", {"name": name, "arguments": arguments})
                parts = [part["text"] for part in result["content"] if part["type"] == "text"]
                if result.get("isError"):
                    raise RuntimeError(" ".join(parts))
                return parts
            except RuntimeError as error:
                if "repo_loading" not in str(error):
                    raise
                if not waiting:
                    print("Waiting for Gortex to finish indexing this checkout.", file=sys.stderr, flush=True)
                    waiting = True
                time.sleep(10)

    def close(self):
        self.child.stdin.close()
        self.child.wait(timeout=30)


def payloads(parts):
    # Gortex can append a separate plain-text session note. Count it, but parse each data block on its own.
    for part in parts:
        try:
            value = json.loads(part)
        except ValueError:
            continue
        if isinstance(value, dict):
            yield value


def returned_sources(parts, source_format):
    if source_format == "json":
        for item in payloads(parts):
            yield item.get("file_path", ""), item.get("source", "")
        return
    # GCX puts tab-separated fields in header order and escapes newlines, tabs and backslashes in source.
    escapes = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\"}
    for part in parts:
        # The daemon can wrap a GCX result in JSON to attach its warmup status.
        if part.startswith("{"):
            part = next((data["results"] for data in payloads([part])
                         if isinstance(data.get("results"), str)), "")
        lines = part.splitlines()
        if not lines or not lines[0].startswith("GCX1 tool=get_symbol_source "):
            continue
        header = dict(field.split("=", 1) for field in lines[0].split()[1:] if "=" in field)
        fields = header.get("fields", "").split(",")
        for line in lines[1:]:
            if line.startswith("#"):
                continue
            record = dict(zip(fields, line.split("\t")))
            if "path" in record and "source" in record:
                yield record["path"], re.sub(r"\\([ntr\\])", lambda m: escapes[m[1]], record["source"])


def normalized(text):
    lines = [re.sub(r"^\s*\d+\s*[|:]\s?", "", line).strip() for line in text.splitlines()]
    return "\n".join(re.sub(r"^export ", "", line) for line in lines if line)


def measure(session, name, path, source_format="json"):
    pattern = r"^export (async )?function " + name + r"\b"
    lookup = subprocess.check_output(
        ["rg", "--color", "never", "--no-heading", "-n", "-g", "*.ts", "-g", "*.tsx", pattern, "."],
        cwd=ROOT, text=True, encoding="utf-8",
    )
    matches = re.findall(r"^(.*?):(\d+):", lookup, re.MULTILINE)
    if len(matches) != 1 or Path(matches[0][0]).as_posix().removeprefix("./") != path:
        raise RuntimeError("The reference definition changed for " + name)
    start = int(matches[0][1]) - 1
    content = (ROOT / path).read_text(encoding="utf-8")
    lines = content.splitlines(keepends=True)
    # These fixtures are exported top-level functions whose closing brace is at column zero.
    end = next(i + 1 for i in range(start + 1, len(lines)) if lines[i].rstrip() == "}")
    source = "".join(lines[start:end])
    references = tokens(lookup)
    # A careful reader starts at the declaration and reads another 40 lines only when necessary.
    excerpts = sum(tokens("".join(lines[i:i + 40])) for i in range(start, end, 40))
    row = {"symbol": name, "path": path, "rg_file": references + tokens(content),
           "rg_40_lines": references + excerpts, "rg_exact": references + tokens(source)}
    found = session.tool("search_symbols", {"query": name, "limit": 3, "format": "json", "fields": "id,name"})
    row.update(gortex=tokens("\n".join(found)), complete=False,
               search_warming=any(data.get("warming", {}).get("warming") for data in payloads(found)))
    candidate = next((item for data in payloads(found) for item in data.get("results", [])
                      if item.get("name") == name and item.get("id")), None)
    if candidate:
        answer = session.tool("get_symbol_source", {"id": candidate["id"], "context_lines": 0, "format": source_format})
        row["gortex"] += tokens("\n".join(answer))
        for returned_path, body in returned_sources(answer, source_format):
            file_path = Path(returned_path).as_posix().replace("\\", "/")
            matches_path = file_path == path or file_path.endswith("/" + path)
            if matches_path and normalized(source) == normalized(body):
                row["complete"] = True
                break
    row["gortex_with_fallback"] = row["gortex"] + (0 if row["complete"] else row["rg_40_lines"])
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--source-format", choices=("json", "gcx"), default="gcx")
    args = parser.parse_args()
    session = Session()
    try:
        server = session.send("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                    "clientInfo": {"name": "nessie-retrieval-benchmark", "version": "1"}})
        session.send("notifications/initialized", {}, notification=True)
        tools = session.send("tools/list", {})["tools"]
        report = {"revision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
                  "source_format": args.source_format, "server_version": server["serverInfo"]["version"],
                  "tokenizer": TOKENIZER.name, "tool_schema_tokens": tokens(wire(tools)),
                  "server_instruction_tokens": tokens(server.get("instructions", "")), "cases": []}
        for name, path in CASES.items():
            row = measure(session, name, path, args.source_format)
            report["cases"].append(row)
            print(wire(row), flush=True)
        report["totals"] = {key: sum(row[key] for row in report["cases"]) for key in
                            ("rg_file", "rg_40_lines", "rg_exact", "gortex", "gortex_with_fallback", "complete")}
        visits = Counter(row["path"] for row in report["cases"])
        repeated = sum((count - 1) * tokens((ROOT / path).read_text(encoding="utf-8"))
                       for path, count in visits.items() if count > 1)
        report["totals"]["rg_reuse_files"] = report["totals"]["rg_file"] - repeated
        print(wire(report["totals"]), flush=True)
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        return 0 if all(row["complete"] for row in report["cases"]) else 1
    finally:
        session.close()


if __name__ == "__main__":
    sys.exit(main())
