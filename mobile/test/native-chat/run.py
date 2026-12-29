"""Run the iPhone chat model checks on a Mac. `ios-module/run.mjs` type-checks the views."""
from pathlib import Path
import platform
import subprocess
import sys
import tempfile


def main():
    tests = Path(__file__).resolve().parents[1]
    sources = tests.parent / "modules" / "nessie-chat" / "ios"
    library = tests.parents[1] / "packages/mobile-ui/ios/Sources/NessieUI"
    suites = {
        "installed-release": ["ChatWire", "InstalledRelease"],
        "chat-read-cache": ["ChatWire", "NativeDeltaCodec", "ChatReadCache", "ChatReadCache+Disk"],
        "channels-home": [
            "ChatWire", "Catalogue.generated", "ChatPath", "ChatIdentityArt",
            "ChannelsHome", "ChannelsHomeArchived", "ChannelsHomeData", "ChannelsHomeTree", "ChannelsHomeCache",
            "ConversationRules",
            "ChatCardCatalogue",
        ],
        "agent-conversations": [
            "ChatWire", "Catalogue.generated", "ChatPath", "ChatCardCatalogue", "ConversationRules", "ConversationMove",
            "ChatSeeds", "Admin/AdminViewer", "AgentConversationList", "AgentExchangeList",
        ],
        "channel-info": ["ChatWire", "ChannelInfoSettings"],
        "chat-alerts": ["ChatWire", "InboxPageOrder", "ChatAlertList"],
        "thread-inbox": ["ChatWire", "InboxPageOrder", "mail/ThreadInboxList"],
        "chat-conversation-logic": ["ChatWire", "ChatIdentityArt", "ChatConversationLogic"],
        "pad-column-sizing": ["Catalogue.generated", "MenuColumnLanes", "PadColumnSizing"],
        "chat-markdown": ["ChatMarkdownParser", "ChatTeamDiagram", "ChatFlowchart"],
        "chat-triggers": ["ChatWire", "ConversationTriggerFacts"],
        "agent-tool-policy": ["ChatWire", "Admin/Agents/AdminAgentToolCatalog"],
        "agent-model-context": ["ChatWire", "Admin/Agents/AdminAgentModels"],
        "chat-cards": ["ChatWire", "ChatCardCatalogue"],
        "calls-native": ["ChatWire", "ChatCardCatalogue", "Calls/CallRingLog", "Calls/CallStartFailure"],
        "agent-failure-notice": ["ChatWire", "ChatAgentFailureNotice"],
        "chat-drafts": ["ChatDraftStore", "PersonStore", "ChatSecretScan", "ChatDrafts"],
        "chat-path": ["ChatPath"],
        "companion-actions": ["ChatWire", "NativeCompanionPlans"],
    }
    with tempfile.TemporaryDirectory() as temporary:
        # Exercise UIKit's actual image decoder without launching a simulator.
        sdk = Path(subprocess.check_output(["xcrun", "--sdk", "macosx", "--show-sdk-path"], text=True).strip())
        support = sdk / "System/iOSSupport"
        avatar = Path(temporary) / "avatar-check"
        subprocess.run(["xcrun", "swiftc", "-target", f"{platform.machine()}-apple-ios17.0-macabi", "-sdk", sdk,
                        "-Fsystem", support / "System/Library/Frameworks", "-I", support / "usr/include",
                        "-L", support / "usr/lib", sources / "ChatAvatarImages.swift",
                        sources / "AvatarVector.swift", library / "Vector/VectorPath.swift",
                        tests / "native-chat/AvatarMemoryCheck.swift", "-o", avatar], check=True)
        subprocess.run([avatar], check=True, timeout=60)

        # One failing suite does not hide the next.
        failed = []
        for name, files in suites.items():
            binary = Path(temporary) / name
            built = subprocess.run(["xcrun", "swiftc", "-swift-version", "5", "-o", binary,
                                    *(sources / (file + ".swift") for file in files), tests / name / "main.swift"])
            if built.returncode or subprocess.run([binary], timeout=60).returncode:
                failed.append(name)
        if failed:
            sys.exit("failed: " + ", ".join(failed))


if __name__ == "__main__":
    main()
