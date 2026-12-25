"""Run the native approval decision checks on a Mac. `ios-module/run.mjs` type-checks the views."""
from pathlib import Path
import subprocess
import tempfile


def main():
    root = Path(__file__).resolve().parent
    sources = root.parents[1] / 'modules/nessie-chat/ios'
    files = [sources / name for name in ('ChatWire.swift', 'NativeApprovalModel.swift',
                                         'NativeApprovalDecisions.swift')]
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', *files, root / 'main.swift', '-o', binary], check=True)
        subprocess.run([binary], check=True, timeout=60)


if __name__ == '__main__':
    main()
