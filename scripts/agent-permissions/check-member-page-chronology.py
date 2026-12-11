"""Check the prospective export against reordered records and late calibration evidence."""
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / 'docs' / 'testing' / 'agent-permissions'
REPLAY = ROOT / 'scripts' / 'agent-permissions' / 'replay-member-page.mjs'


def invoke(packet, out=None):
    args = ['node', REPLAY, '--qualify', packet, hashlib.sha256(packet.read_bytes()).hexdigest()]
    if out:
        args.append(out)
    return subprocess.run(args, cwd=ROOT, capture_output=True)


def reject(packet, out, reason):
    run = invoke(packet, out)
    assert run.returncode != 0 and reason in run.stderr.decode(), run.stderr
    assert not out.exists()


def check(work):
    out = work / 'export'
    reject(DOCS / '306835dc-member-page-reads.json.gz', out, 'late calibration cannot qualify an export')
    original = DOCS / '306835dc-member-page-calibrated.json.gz'
    files = json.loads(gzip.decompress(original.read_bytes()))
    for name in files:
        if name.endswith('.ndjson'):
            files[name] = '\n'.join(reversed(files[name].splitlines())) + '\n'
    test_packet = work / 'reordered.json.gz'

    def archive():
        test_packet.write_bytes(gzip.compress(json.dumps(files).encode(), mtime=0))

    archive()
    reordered = invoke(test_packet)
    assert reordered.returncode == 0, reordered.stderr
    assert reordered.stdout == (DOCS / '306835dc-member-page-calibrated-replay.json').read_bytes()
    cases = json.loads(files['plan.json'])['cases']
    late = json.loads(files[cases[0]['lanes']['control']['attempts']['agent'] + '-boundary.json'])['after']['at']
    reason = 'all calibration observers must finish before the first measured request'
    original_times = files['http-time.ndjson']
    trace = [json.loads(line) for line in original_times.splitlines()]
    attempt = cases[-1]['lanes']['calibration']['attempts']['api']
    response, = [e for e in trace if e['attempt'] == attempt and e['event'] == 'response']
    response['utc'] = late
    files['http-time.ndjson'] = ''.join(json.dumps(e) + '\n' for e in trace)
    archive()
    reject(test_packet, out, reason)
    files['http-time.ndjson'] = original_times
    name = cases[-1]['lanes']['calibration']['attempts']['agent'] + '-boundary.json'
    boundary = json.loads(files[name])
    boundary['after']['at'] = late
    files[name] = json.dumps(boundary)
    archive()
    reject(test_packet, out, reason)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as directory:
        check(Path(directory))
    print('Reordered records reproduced the score. Archived, late HTTP and late worker exports were refused.')
