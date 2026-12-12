"""Type-check the native approval views and run the decision checks on a Mac."""
from pathlib import Path
import subprocess
import tempfile


def main():
    root = Path(__file__).resolve().parent
    sources = root.parents[1] / 'modules/nessie-chat/ios'
    views = sorted(sources.glob('NativeApproval*.swift')) + [sources / 'ChatWire.swift', sources / 'NativeCardSupport.swift',
                                                        sources / 'ChatCardShell.swift']
    sdk = subprocess.check_output(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path'], text=True).strip()
    subprocess.run(['xcrun', 'swiftc', '-typecheck', '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator',
                    *views, root / 'ViewStubs.swift'], check=True)
    files = [sources / name for name in ('ChatWire.swift', 'NativeApprovalModel.swift',
                                         'NativeApprovalDecisions.swift')]
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', *files, root / 'main.swift', '-o', binary], check=True)
        subprocess.run([binary], check=True, timeout=60)


if __name__ == '__main__':
    main()
