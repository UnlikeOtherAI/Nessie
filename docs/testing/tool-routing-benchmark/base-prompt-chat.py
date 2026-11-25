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


def cases_for(suite, label):
    if suite == "wording":
        fixture = json.loads(Path(__file__).with_name("wording-cases.json").read_text(encoding="utf-8"))
        return {case["id"]: [case["prompt"]] for case in fixture}
    if suite == "now-and-later":
        return {"schedule_and_act": [
            f"Schedule a one-time task named {label} tomorrow at 18:00 UTC to count my active schedules and report here. Also check the list now and tell me how many are active, including the one you just saved.",
            f"Cancel {label}.",
        ]}
    if suite == "discovery":
        return {
            "deferred_read": ["Search my accessible documents for the exact phrase 'plum lantern 821'. Tell me whether the search returned a document. Only read."],
            "worker_read": ["Ask a separate tool worker to search my accessible documents for 'spruce lantern 914'. Tell me whether it found a document. Only read."],
        }
    if suite == "shared":
        return {"shared_arithmetic": ["What is 38 plus 45? Reply with the number."]}
    if suite == "actions":
        return {
            "role_cs": ["Stačí být správcem týmu, abych mohl změnit přihlašovací údaje sdíleného cloudového prohlížeče? Kde se to nastavuje?"],
            "schedule_write": [
                f"Create a scheduled task named {label} here. Tomorrow at 15:00 UTC, check the Monday packing list and report missing items.",
                f"Change the {label} task to check the Tuesday packing list instead. Keep the same timing and destination.",
                f"Cancel the {label} task now.",
            ],
        }
    return CASES


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="Loopback development API including /api")
    parser.add_argument("--arm", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--repeat", type=int, default=2)
    parser.add_argument("--suite", choices=["base", "actions", "discovery", "shared", "now-and-later", "wording"], default="base")
    parser.add_argument("--schedule-label", help="Fresh synthetic task name for create, amend and cancel")
    parser.add_argument("--agent-id", help="Existing shared fixture agent")
    parser.add_argument("--channel-id", help="Existing channel bound to the shared fixture agent")
    args = parser.parse_args()
    if args.suite == "wording" and args.repeat != 1:
        parser.error("Use --repeat 1 for wording. Its fixture includes both orders and their distinct records.")
    if args.suite in {"actions", "now-and-later"} and (not args.schedule_label or args.repeat != 1):
        parser.error("Scheduled changes require a fresh --schedule-label and --repeat 1")
    if args.suite == "shared" and not (args.agent_id and args.channel_id):
        parser.error("The shared suite needs --agent-id and --channel-id")
    cases = cases_for(args.suite, args.schedule_label)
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

    def text_replies(route):
        # These cases request a written answer. A connect-account card can arrive
        # mid-run, before the model has reported what the accessible search found.
        return [item for item in request(route) if item.get("role") == "assistant"
                and not (item.get("metadata") or {}).get("card")]

    with args.out.open("x", encoding="utf-8") as output:
        token = token or request("/auth/dev-login")["token"]
        if args.suite == "shared":
            agent, channel = args.agent_id, args.channel_id
        else:
            home = request("/personal-assistant/bootstrap", {})
            agent, channel = home["agent"]["id"], home["channel"]["id"]
        for repeat in range(1, args.repeat + 1):
            for case in cases if repeat % 2 else reversed(cases):
                chat = request(f"/agents/{agent}/conversations", {
                    "channelId": channel, "title": f"{args.arm} {case} {repeat}",
                })
                thread = chat["conversation"]["id"]
                route = f"/threads/{thread}/messages"
                for turn, prompt in enumerate(cases[case], start=1):
                    start = time.monotonic()
                    utc = datetime.datetime.now(datetime.timezone.utc).isoformat()
                    submission = request(route, {"content": prompt})
                    root_id = submission["message"]["id"] if "message" in submission else submission["id"]
                    answer = None
                    while time.monotonic() - start < 150:
                        time.sleep(1)
                        replies = text_replies(route)
                        if args.suite == "shared" and len(replies) < turn:
                            replies = text_replies(f"{route}?rootMessageId={root_id}")
                        if len(replies) >= turn:
                            answer = replies[-1].get("content", "")
                            break
                    row = dict(arm=args.arm, case=case, repeat=repeat, turn=turn, thread_id=thread,
                               utc=utc, message_id=root_id, prompt=prompt, answer=answer, ms=round((time.monotonic()-start)*1000))
                    print(json.dumps(row, ensure_ascii=False), file=output, flush=True)
                    if answer is None:
                        # A later answer in this thread cannot be attributed to another submission.
                        break


if __name__ == "__main__":
    run()
