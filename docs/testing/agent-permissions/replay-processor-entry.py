"""Rebuild the assigned-item captures and append them to the pinned 75-pass/one-fail score."""
import hashlib
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tarfile
import tempfile

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
SCRIPTS = ROOT / 'scripts' / 'agent-permissions'
prior = runpy.run_path(str(DOCS / 'replay-source-item.py'))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(raw, work):
    for name, blob in [('score.mjs', '64e25fe85ba641dcb268cdbe66209155f507e14d'),
                       ('score-batches.mjs', '5f3b1b2cf9ca85cecaeef780cb351e4555aa67e6')]:
        source = (SCRIPTS / name).read_bytes().replace(b'\r\n', b'\n')
        assert hashlib.sha1(f'blob {len(source)}\0'.encode() + source).hexdigest() == blob
    original = DOCS / '306835dc-source-item.tar.gz'
    assert sha(original) == prior['PACKET_SHA']
    with tarfile.open(original) as archive:
        archive.extractall(work, filter='data')
    scored = work / 'score'
    prior['score_with_goal'](work, scored)
    combined = work / 'combined.json'
    manifest = json.loads(combined.read_bytes())
    fresh = work / 'new'
    subprocess.run(['node', SCRIPTS / 'reconcile-source-item.mjs', raw, fresh,
                    DOCS / 'scored-306835dc-75-batches.json'], check=True)
    new = json.loads((fresh / 'manifest.json').read_bytes())
    batches = new['batches'][4:]
    assert new['inventory'] == manifest['inventory'] and new['batches'][:4] == manifest['batches'][:4]
    assert len(batches) == 25
    for batch in batches:
        name = batch['name']
        assert name.startswith('processor-entry-')
        shutil.copytree(fresh / name, scored / name)
    manifest['batches'].extend(batches)
    combined.write_bytes((json.dumps(manifest, indent=2) + '\n').encode())
    result = subprocess.run(['node', SCRIPTS / 'score-batches.mjs', combined, sha(combined), scored],
                            stdout=subprocess.PIPE, check=False)
    report = json.loads(result.stdout)
    assert result.returncode == 1 and report['inventoryKeys'] == 1304
    return result.stdout, (fresh / 'width.json').read_bytes()


if __name__ == '__main__':
    scratch = ROOT / '.artifacts'
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as name:
        work = Path(name)
        if len(sys.argv) == 3:
            raw, output = map(Path, sys.argv[1:])
            report, width = run(raw, work)
            output.mkdir(exist_ok=False)
            (output / 'report.json').write_bytes(report)
            (output / 'width.json').write_bytes(width)
        else:
            packet = DOCS / '306835dc-processor-entry.tar.gz'
            assert sha(packet) == 'ad778641951b6692ca8c3515bd3ca89bfb4ded7349ba6807c6dbe129be01d7f8'
            with tarfile.open(packet) as archive:
                archive.extractall(work / 'packet', filter='data')
            report, width = run(work / 'packet' / 'raw', work)
            for filename, actual in [('report.json', report), ('width.json', width)]:
                assert (work / 'packet' / filename).read_bytes() == actual
        score = json.loads(report)
        print({k: score[k] for k in ('qualified', 'failed', 'incomplete', 'unmeasured')})
        print('Report SHA-256', hashlib.sha256(report).hexdigest())
        print(width.decode().strip())
