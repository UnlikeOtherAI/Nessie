"""Package the inputs of one completed permission score for offline replay."""

import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath, PureWindowsPath
import sys
import tarfile


def archive_score(manifest_path, manifest_digest):
    root = manifest_path.resolve().parent
    seen = {}
    compressed = io.BytesIO()
    with gzip.GzipFile(fileobj=compressed, mode="wb", mtime=0) as gzip_file:
        with tarfile.open(fileobj=gzip_file, mode="w") as archive:
            def include(name, digest):
                relative = PurePosixPath(name)
                if (relative.is_absolute() or PureWindowsPath(name).anchor or "\\" in name
                        or ".." in relative.parts or relative.as_posix() != name or relative.suffix != ".json"):
                    raise ValueError(f"Expected a relative JSON input: {name}")
                path = (root / name).resolve(strict=True)
                path.relative_to(root)
                data = path.read_bytes()
                if hashlib.sha256(data).hexdigest() != digest:
                    raise ValueError(f"Input digest mismatch: {name}")
                if name not in seen:
                    header = tarfile.TarInfo(name)
                    header.size = len(data)
                    archive.addfile(header, io.BytesIO(data))
                    seen[name] = digest
                elif seen[name] != digest:
                    raise ValueError(f"Conflicting references: {name}")
                return data

            manifest = json.loads(include(manifest_path.name, manifest_digest))
            inventory = manifest["inventory"]
            include(inventory["file"], inventory["sha256"])
            for batch in manifest["batches"]:
                plan, index = batch["plan"], batch["index"]
                include(plan["file"], plan["sha256"])
                captures = json.loads(include(index["file"], index["sha256"]))
                for capture in captures["files"]:
                    name = PurePosixPath(index["file"]).parent / capture["file"]
                    include(name.as_posix(), capture["sha256"])

    output = root / "scorer-inputs.tar.gz"
    with output.open("xb") as destination:
        destination.write(compressed.getbuffer())
    print(f"{output.name}  {hashlib.sha256(compressed.getbuffer()).hexdigest()}  {len(seen)} inputs")


if __name__ == "__main__":
    archive_score(Path(sys.argv[1]), sys.argv[2])
