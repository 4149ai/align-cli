"""Mirror stable releases from public npm without installing or running package code."""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
from urllib.request import urlopen

REGISTRY = 'https://registry.npmjs.org'
NAME = '@4149ai/align'
FIRST = (0, 3, 7)
DEST = Path('package')
ALLOWED = re.compile(r'package/(?:README\.md|package\.json|npm-shrinkwrap\.json|dist/(?:shared/|products/)?[\w-]+\.js)', re.ASCII)


def download(url):
    with urlopen(url, timeout=30) as response:
        data = response.read(8_000_001)
    if len(data) > 8_000_000:
        raise ValueError('Unexpectedly large release')
    return data


def unpack(data, version, integrity):
    digest = base64.b64encode(hashlib.sha512(data).digest()).decode()
    if integrity != 'sha512-' + digest:
        raise ValueError('npm integrity mismatch')
    files = {}
    size = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        for item in archive:
            size += item.size
            if (not item.isfile() or not ALLOWED.fullmatch(item.name)
                    or item.name in files or size > 16_000_000):
                raise ValueError('Unexpected npm archive entry')
            files[item.name] = archive.extractfile(item).read()
    required = {'package/package.json', 'package/README.md', 'package/npm-shrinkwrap.json',
                'package/dist/cli.js', 'package/dist/shared/index.js'}
    if not required.issubset(files):
        raise ValueError('Incomplete package')
    manifest = json.loads(files['package/package.json'])
    if manifest['name'] != NAME or manifest['version'] != version:
        raise ValueError('Unexpected package identity')
    return files


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def sync():
    if git('status', '--porcelain') or git('branch', '--show-current') != 'main':
        raise RuntimeError('Run from a clean mirror checkout on main')
    registry = json.loads(download(f'{REGISTRY}/@4149ai%2falign'))
    versions = sorted((tuple(map(int, v.split('.'))), v) for v in registry['versions']
                      if re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', v))
    tags = set(git('tag', '--list').splitlines())
    for number, version in versions:
        tag = 'v' + version
        if number < FIRST or tag in tags:
            continue
        dist = registry['versions'][version]['dist']
        url = f'{REGISTRY}/{NAME}/-/align-{version}.tgz'
        if dist['tarball'] != url:
            raise ValueError('Unexpected tarball origin')
        files = unpack(download(url), version, dist['integrity'])
        print(f'{tag}: verified {len(files)} files against npm SHA-512', flush=True)
        if DEST.exists():
            shutil.rmtree(DEST)
        for name, data in files.items():
            path = Path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        Path('package/dist/cli.js').chmod(0o755)
        git('add', '-A', '--', 'package')
        git('commit', '-m', f'Mirror {NAME}@{version}', '-m', dist['integrity'])
        git('tag', tag)
        if sys.argv[1:] == ['--push']:
            git('push', '--atomic', 'origin', 'HEAD:refs/heads/main', f'refs/tags/{tag}')


if __name__ == '__main__':
    sync()
