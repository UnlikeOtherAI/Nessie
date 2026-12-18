"""Run the iPhone chat model checks and type-check the decision views against the simulator SDK."""
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    tests = Path(__file__).resolve().parents[1]
    sources = tests.parent / "modules" / "nessie-chat" / "ios"
    suites = {
        "channels-home": [
            "ChatWire", "Catalogue.generated", "ChatPath", "ChatIdentityArt",
            "ChannelsHome", "ChannelsHomeCache",
        ],
        "agent-conversations": [
            "ChatWire", "Catalogue.generated", "ChatPath", "ChatCardCatalogue", "ConversationRules", "ConversationMove",
            "ChatSeeds", "AgentConversationList",
        ],
        "chat-conversation-logic": ["ChatWire", "ChatIdentityArt", "ChatConversationLogic"],
        "pad-column-sizing": ["Catalogue.generated", "MenuColumnLanes", "PadColumnSizing"],
        "chat-markdown": ["ChatMarkdownParser"],
        "chat-cards": ["ChatWire", "ChatCardCatalogue"],
        "agent-failure-notice": ["ChatWire", "ChatAgentFailureNotice"],
        "chat-drafts": ["ChatDraftStore", "ChatSecretScan", "ChatDrafts"],
        "chat-path": ["ChatPath"],
        "companion-actions": ["ChatWire", "NativeCompanionPlans"],
    }
    with tempfile.TemporaryDirectory() as temporary:
        for name, files in suites.items():
            binary = Path(temporary) / name
            subprocess.run(["xcrun", "swiftc", "-swift-version", "5", "-o", binary,
                            *(sources / (file + ".swift") for file in files),
                            tests / name / "main.swift"], check=True)
            subprocess.run([binary], check=True, timeout=60)

    subprocess.run([sys.executable, tests / "chat-composer" / "run.py"], check=True)
    subprocess.run([sys.executable, tests / "native-approval" / "run.py"], check=True)
    sdk = subprocess.check_output(["xcrun", "--sdk", "iphonesimulator", "--show-sdk-path"], text=True).strip()
    views = ["ChatWire", "ChatCardShell", "NativeCardSupport", "NativeCompanionPlans", "NativeCompanionSupport",
             "NativeResearchActions", "NativeOutcomeCard", "NativeWorkflowRunCard", "NativeConnectCards"]
    subprocess.run(["xcrun", "swiftc", "-typecheck", "-sdk", sdk, "-target", "arm64-apple-ios17.0-simulator",
                    *(sources / (file + ".swift") for file in views),
                    tests / "companion-actions" / "TypecheckStubs.swift"], check=True)


if __name__ == "__main__":
    main()
