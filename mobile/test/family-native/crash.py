"""Print what a crash report says: the reason, any message the app left, and where it stopped.

python3 crash.py <report.ips>
"""
import json
import sys


def main():
    text = open(sys.argv[1], encoding='utf-8', errors='replace').read()
    body = json.loads(text.split('\n', 1)[1])
    exception = body.get('exception', {})
    print(exception.get('type'), exception.get('signal'), exception.get('subtype', ''))
    print('termination:', json.dumps(body.get('termination', {}))[:400])
    for name, lines in (body.get('asi') or {}).items():
        print('message from', name + ':', ' | '.join(lines)[:1200])
    images = body.get('usedImages', [])
    for thread in body.get('threads', []):
        if not thread.get('triggered'):
            continue
        for frame in thread.get('frames', [])[:24]:
            image = images[frame['imageIndex']].get('name', '?') if frame.get('imageIndex', -1) < len(images) else '?'
            print('  ', image, frame.get('symbol', hex(frame.get('imageOffset', 0)))[:160])


if __name__ == '__main__':
    main()
