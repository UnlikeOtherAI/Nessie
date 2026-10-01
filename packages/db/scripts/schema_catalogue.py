"""Prisma structural facts only; no authorization or legacy owner inference."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]

def read_models(source=None):
    source = source if source is not None else (ROOT / 'api/prisma/schema.prisma').read_text()
    models = {}
    for name, body in re.findall(r'^model (\w+)\s*\{([\s\S]*?)^\}', source, re.M):
        table = re.search(r'@@map\("([^\"]+)"\)', body)
        fields = {}
        for line in body.splitlines():
            match = re.match(r'^\s*(\w+)\s+(Unsupported\("[^\"]+"\)|\w+)([?\[\]]*)\s*(.*)$', line)
            if match:
                field, kind, flags, attrs = match.groups()
                column = re.search(r'@map\("([^\"]+)"\)', attrs)
                fields[field] = {'column': column[1] if column else field, 'type': kind,
                                 'array': '[]' in flags, 'nullable': '?' in flags, 'attrs': attrs}
        models[name] = {'table': table[1] if table else name, 'fields': fields}
    return models
