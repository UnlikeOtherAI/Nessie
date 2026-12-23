"""Write the parts of NessieChatModule.swift that the pages share, without its Expo module and view.

Another probe app passes its own folder for the result: python3 glue.py <folder>.
"""
from pathlib import Path
import re
import sys

EXPO = ('class NessieChatModule', 'class ChatCreationPresenter', 'class ChatSurfaceView')


def main():
    root = Path(__file__).resolve().parent
    source = (root / '../../modules/nessie-chat/ios/NessieChatModule.swift').read_text(encoding='utf-8')
    lines, dropping = [], False
    for line in source.replace('import ExpoModulesCore\n', '').splitlines():
        if re.match(r'\S', line) and any(name in line for name in EXPO):
            dropping = True
        if not dropping:
            lines.append(line)
        elif line == '}':
            dropping = False
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else root / '.artifacts'
    target.mkdir(parents=True, exist_ok=True)
    (target / 'Glue.swift').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    if dropping:
        sys.exit('A dropped declaration of NessieChatModule.swift has no end.')


if __name__ == '__main__':
    main()
