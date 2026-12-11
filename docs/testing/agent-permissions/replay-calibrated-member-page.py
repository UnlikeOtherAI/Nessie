"""Append the independently calibrated 09.05 key to the verified processor-entry report."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import tarfile
import tempfile

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
SCRIPTS = ROOT / 'scripts' / 'agent-permissions'
PRIOR = runpy.run_path(str(DOCS / 'replay-processor-entry.py'))
PRIOR_SHA = '7296fdcca8c5c8a071f2715bd566b77743ee858416a25bcf8c83bc4f00a91390'
PACKET = DOCS / '306835dc-member-page-calibrated.json.gz'
PACKET_SHA = '605d1a458df68caf530ae9518d1df40ee7eb31349cd7a6d5e8126a55cc06c672'
REPORT_SHA = '4e9eac2befdca0f27eff088a2c44a26a527e6bf159bc1cb78aadf8fdd86134a4'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replay(work):
    packet = DOCS / '306835dc-processor-entry.tar.gz'
    assert digest(packet.read_bytes()) == 'ad778641951b6692ca8c3515bd3ca89bfb4ded7349ba6807c6dbe129be01d7f8'
    with tarfile.open(packet) as archive:
        archive.extractall(work / 'prior', filter='data')
    previous, width = PRIOR['run'](work / 'prior' / 'raw', work)
    assert digest(previous) == PRIOR_SHA and previous == (work / 'prior' / 'report.json').read_bytes()
    assert width == (work / 'prior' / 'width.json').read_bytes()
    result = append_member(previous, work / 'combined.json', work / 'score')
    report = json.loads(result)
    assert [report[k] for k in ('inventoryKeys', 'measured', 'qualified', 'failed', 'incomplete',
                               'unmeasured', 'unclassified')] == [1304, 79, 77, 1, 1, 1225, 45]
    return result


def append_member(previous, combined, scored):
    baseline = json.loads(previous)
    manifest = json.loads(combined.read_bytes())
    assert digest(combined.read_bytes()) == baseline['manifestSha256']
    name = 'calibrated-member-page'
    out = scored / name
    focused = subprocess.check_output(['node', SCRIPTS / 'replay-member-page.mjs', '--qualify', PACKET, PACKET_SHA, out], cwd=ROOT)
    assert focused == (DOCS / '306835dc-member-page-calibrated-replay.json').read_bytes()
    result = json.loads(focused)
    assert result['dispositions'] == ['PASS'] * 50 and result['countedKeys'] == 1
    key = result['inventoryResult']['key']['key']
    assert key in baseline['missing']
    batch = {'name': name}
    for field in ('plan', 'index'):
        filename = field + '.json'
        batch[field] = {'file': name + '/' + filename, 'sha256': digest((out / filename).read_bytes())}
    manifest['batches'].append(batch)
    combined.write_bytes((json.dumps(manifest, indent=2) + '\n').encode())
    run = subprocess.run(['node', SCRIPTS / 'score-batches.mjs', combined, digest(combined.read_bytes()), scored],
                         stdout=subprocess.PIPE)
    assert run.returncode == 1
    report = json.loads(run.stdout)
    assert report['sources'][:-1] == baseline['sources']
    assert [c for c in report['cases'] if c['key'] != key] == baseline['cases']
    assert [c for c in report['cases'] if c['key'] == key] == [
        {'key': key, 'verdict': 'PASS', 'attempts': [{'batch': name, 'verdict': 'PASS'}]}]
    assert report['missing'] == [k for k in baseline['missing'] if k != key]
    assert report['inventorySha256'] == baseline['inventorySha256']
    return run.stdout


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as directory:
        raw = replay(Path(directory))
    assert digest(raw) == REPORT_SHA
    print('79 measured of 1,304. 77 qualified, 1 failed, 1 incomplete, 1,225 unmeasured.')
    print('Report SHA-256', digest(raw))
