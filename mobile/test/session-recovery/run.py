"""Verify the shared-session upgrade against the real WebKit cookie store on Apple silicon."""
from pathlib import Path
import subprocess
import tempfile


def main():
    root = Path(__file__).resolve().parent
    sources = root.parents[1] / 'modules/nessie-chat/ios'
    sdk = Path(subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip())
    support = sdk / 'System/iOSSupport'
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios17.0-macabi', '-sdk', sdk,
                        '-Fsystem', support / 'System/Library/Frameworks', '-I', support / 'usr/include',
                        '-L', support / 'usr/lib', sources / 'NativeSession.swift',
                        root / 'RecoveryCheck.swift', '-o', binary], check=True)
        subprocess.run([binary], check=True, timeout=30)


if __name__ == '__main__':
    main()
