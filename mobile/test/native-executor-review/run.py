"""Run the Nessie Computer review's confirm rules on a Mac. `ios-module/run.mjs` type-checks the views."""
from pathlib import Path
import subprocess
import tempfile


def main():
    root = Path(__file__).resolve().parent
    rules = root.parents[1] / 'modules/nessie-chat/ios/NativeExecutorConfirmRules.swift'
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', rules, root / 'main.swift', '-o', binary], check=True)
        subprocess.run([binary], check=True, timeout=60)


if __name__ == '__main__':
    main()
