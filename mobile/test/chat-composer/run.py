"""Compile the iPhone composer's pure sources with their contract checks and run them on macOS."""
from pathlib import Path
import subprocess
import tempfile

SOURCES = [
    'ChatWire.swift',
    'ChatSecretScan.swift',
    'ChatDraftStore.swift',
    'PersonStore.swift',
    'ChatDrafts.swift',
    'ChatMentions.swift',
    'ChatSendReconciliation.swift',
]


def main():
    root = Path(__file__).resolve().parent
    sources = root.parents[1] / 'modules/nessie-chat/ios'
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', '-o', binary, *[sources / name for name in SOURCES], root / 'main.swift'],
                       check=True)
        subprocess.run([binary], check=True, timeout=60)


if __name__ == '__main__':
    main()
