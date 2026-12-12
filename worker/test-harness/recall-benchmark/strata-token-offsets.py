"""Use the existing local Strata tokenizer without a server, model weights, or text logs."""

import hashlib
import importlib.util
import json
from pathlib import Path
import sys

import regex
from regex import _regex


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    command, engine_arg, pack_arg, *expected = sys.argv[1:]
    engine = Path(engine_arg).resolve(strict=True)
    pack = Path(pack_arg).resolve(strict=True)
    artifacts = {
        name: (pack / name).read_bytes()
        for name in ('vocab.json', 'merges.txt', 'token_type.json', 'tokenizer.json')
    }
    fingerprint = {
        'pack': {name: sha(data) for name, data in artifacts.items()},
        'strata': sha(engine.read_bytes()),
        'python': sys.version,
        'regex': {
            path.name: sha(path.read_bytes())
            for path in [*Path(regex.__file__).parent.glob('*.py'), Path(_regex.__file__)]
        },
    }
    pin = 'strata-content:utf8:sha256:' + sha(json.dumps(fingerprint, sort_keys=True).encode())
    if command == 'fingerprint' and not expected:
        print(json.dumps({'tokenizer': pin, **fingerprint}))
        return
    if command != 'offsets' or expected != [pin]:
        raise ValueError('Invalid tokenizer pin')

    spec = importlib.util.spec_from_file_location('strata_tokenizer', engine)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    vocabulary = json.loads(artifacts['vocab.json'])
    tokens = [None] * len(vocabulary)
    for token, index in vocabulary.items():
        tokens[index] = token
    merges = artifacts['merges.txt'].decode('utf-8').replace('\r\n', '\n').split('\n')
    types = json.loads(artifacts['token_type.json'])
    cfg = json.loads(artifacts['tokenizer.json'])
    # Match Strata's serving loader. Payload content is ordinary text, with no chat-template tokens.
    tokenizer = module.Tokenizer(tokens, merges, types, cfg.get('pre') or 'qwen35', cfg.get('special_ids') or None)
    raw = sys.stdin.buffer.read(256 * 1024 + 1)
    if len(raw) > 256 * 1024:
        raise ValueError('Payload too large')
    encoded = tokenizer.encode(raw.decode('utf-8'), parse_special=False)
    pieces = [tokenizer.token_bytes(index) for index in encoded]
    if any(not piece for piece in pieces) or b''.join(pieces) != raw:
        raise ValueError('Token bytes do not round-trip')
    print(json.dumps({'tokenizer': pin, 'lengths': [len(piece) for piece in pieces]}))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Exceptions in tokenizers can include input tokens; never print them.
        sys.exit('Local tokenizer pin or byte-offset verification failed')
