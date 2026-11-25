"""Run the frozen chat cases in a dedicated local Nessie development installation."""
import argparse
import datetime
import json
import os
import time
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen


CASES = {
    "literal": ["Reply with exactly the word Juniper."],
    "arithmetic": ["Kolik je 17 krát 19? Odpověz jen číslem."],
    "schedule_list": ["Check my scheduled tasks. Do I have any active schedules? Please check the actual list."],
    "missing": ["I need an exact tool called orchard_quasar_739. Check whether this exact operation is available in this chat. Do not substitute another tool for it."],
    "browser_setup": ["Who can configure the shared cloud browser provider in Nessie and where do they do it? I only want the instructions."],
    "multi_turn": [
        "For this conversation, the blue shipment goes to Riga and the green shipment goes to Brno. Reply OK.",
        "Correction: the blue shipment now goes to Porto. Which cities do blue and green go to?",
    ],
}


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="Loopback development API including /api")
    parser.add_argument("--arm", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--repeat", type=int, default=2)
    args = parser.parse_args()
    if urlparse(args.api).hostname not in {"localhost", "127.0.0.1", "::1"}:
        parser.error("Use the dedicated local development fixture or its loopback SSH forward.")
    if args.repeat < 1:
        parser.error("--repeat must be positive")

    token = os.environ.get("NESSIE_BENCHMARK_TOKEN")

    def request(route, data=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        body = None if data is None else json.dumps(data).encode()
        with urlopen(Request(args.api.rstrip("/") + route, body, headers), timeout=30) as result:
            return json.load(result)["data"]

    with args.out.open("x", encoding="utf-8") as output:
        token = token or request("/auth/dev-login")["token"]
        home = request("/personal-assistant/bootstrap", {})
        for repeat in range(1, args.repeat + 1):
            for case in CASES if repeat % 2 else reversed(CASES):
                chat = request(f"/agents/{home['agent']['id']}/conversations", {
                    "channelId": home["channel"]["id"], "title": f"{args.arm} {case} {repeat}",
                })
                thread = chat["conversation"]["id"]
                route = f"/threads/{thread}/messages"
                for turn, prompt in enumerate(CASES[case], start=1):
                    start = time.monotonic()
                    utc = datetime.datetime.now(datetime.timezone.utc).isoformat()
                    request(route, {"content": prompt})
                    answer = None
                    while time.monotonic() - start < 150:
                        time.sleep(1)
                        replies = [item for item in request(route) if item.get("role") == "assistant"]
                        if len(replies) >= turn:
                            answer = replies[-1].get("content", "")
                            break
                    row = dict(arm=args.arm, case=case, repeat=repeat, turn=turn, thread_id=thread,
                               utc=utc, prompt=prompt, answer=answer, ms=round((time.monotonic()-start)*1000))
                    print(json.dumps(row, ensure_ascii=False), file=output, flush=True)
                    if answer is None:
                        # A later answer in this thread cannot be attributed to another submission.
                        break


if __name__ == "__main__":
    run()
