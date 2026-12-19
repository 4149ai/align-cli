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
REPO = '4149ai/align-cli'
FIRST = (0, 3, 7)
DEST = Path('package')
ALLOWED = re.compile(r'package/(?:README\.md|package\.json|npm-shrinkwrap\.json|dist/(?:shared/|products/|resources/|shared/kinds/)?[\w-]+\.js)', re.ASCII)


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


def publish_release(version, previous, latest, integrity, files):
    tag = 'v' + version
    # A run may have stopped after pushing its tag. Check the tag itself
    # against npm before publishing, even if main has since advanced.
    archive = subprocess.check_output(['git', 'archive', '--format=tar', tag, 'package'])
    with tarfile.open(fileobj=io.BytesIO(archive)) as tree:
        tagged = {item.name: tree.extractfile(item).read()
                  for item in tree if item.isfile()}
    if tagged != files:
        raise ValueError(f'{tag} differs from npm')

    base = f'https://github.com/{REPO}'
    if previous:
        summary = f'[Compare with {previous}]({base}/compare/{previous}...{tag})'
    elif version == '0.3.7':
        summary = 'First mirrored release. Posts can include code references, and web links in post details are clickable.'
    else:
        summary = 'First version available in the public CLI mirror.'
    notes = f"""[Inspect the CLI]({base}/tree/{tag}/package) · [View on npm](https://www.npmjs.com/package/{NAME}/v/{version}) · [Verify the files]({base}#verify-a-release)

{summary}

### Install this version

```sh
npm install -g {NAME}@{version}
align --version
```

### npm archive integrity

`{integrity}`

The digest covers the npm tarball. GitHub’s source archives also contain the mirror documentation and workflow.
"""
    subprocess.run(['gh', 'release', 'create', tag, '--repo', REPO, '--verify-tag',
                    '--title', f'Align CLI {version}', '--notes-file', '-',
                    '--latest=' + ('true' if version == latest else 'false')],
                   input=notes, text=True, check=True)


def sync():
    if git('status', '--porcelain') or git('branch', '--show-current') != 'main':
        raise RuntimeError('Run from a clean mirror checkout on main')
    registry = json.loads(download(f'{REGISTRY}/@4149ai%2falign'))
    versions = sorted((tuple(map(int, v.split('.'))), v) for v in registry['versions']
                      if re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', v))
    tags = set(git('tag', '--list').splitlines())
    push = sys.argv[1:] == ['--push']
    released = set()
    if push:
        released = set(subprocess.check_output([
            'gh', 'api', '--paginate', f'repos/{REPO}/releases?per_page=100',
            '--jq', '.[] | select(.draft == false) | .tag_name'
        ], text=True).splitlines())
    previous = None
    for number, version in versions:
        if number < FIRST:
            continue
        tag = 'v' + version
        if tag in tags and (not push or tag in released):
            previous = tag
            continue
        dist = registry['versions'][version]['dist']
        url = f'{REGISTRY}/{NAME}/-/align-{version}.tgz'
        if dist['tarball'] != url:
            raise ValueError('Unexpected tarball origin')
        files = unpack(download(url), version, dist['integrity'])
        print(f'{tag}: verified {len(files)} files against npm SHA-512', flush=True)
        if tag not in tags:
            write_version(tag, version, dist['integrity'], files)
            if push:
                git('push', '--atomic', 'origin', 'HEAD:refs/heads/main', f'refs/tags/{tag}')
        if push and tag not in released:
            publish_release(version, previous, registry['dist-tags']['latest'], dist['integrity'], files)
        previous = tag


def write_version(tag, version, integrity, files):
    if DEST.exists():
        shutil.rmtree(DEST)
    for name, data in files.items():
        path = Path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    Path('package/dist/cli.js').chmod(0o755)
    git('add', '-A', '--', 'package')
    git('commit', '-m', f'Mirror {NAME}@{version}', '-m', integrity)
    git('tag', tag)


if __name__ == '__main__':
    sync()
