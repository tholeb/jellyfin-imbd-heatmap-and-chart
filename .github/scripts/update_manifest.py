"""Adds a release to a plugin repository manifest.

Usage: update_manifest.py ZIP_FILE VERSION SOURCE_URL [MANIFEST]
"""
import hashlib
import json
import sys
import zipfile


def update(manifest, meta, version, source_url, checksum):
    plugin = next((p for p in manifest if p['guid'] == meta['guid']), None)
    if plugin is None:
        plugin = {'guid': meta['guid'], 'versions': []}
        manifest.append(plugin)
    for key in ('name', 'description', 'overview', 'owner', 'category'):
        plugin[key] = meta[key]

    # Keep every other version; only drop entries for this exact version (re-run of the same release)
    versions = [v for v in plugin.get('versions', []) if v['version'] != version]
    versions.append({
        'version': version,
        'changelog': meta['changelog'],
        # Minimum server version, set in build.yaml: later servers accept it too
        'targetAbi': meta['targetAbi'],
        'sourceUrl': source_url,
        'checksum': checksum,
        'timestamp': meta['timestamp'],
    })
    versions.sort(key=lambda v: tuple(int(x) for x in v['version'].split('.')), reverse=True)
    plugin['versions'] = versions


def main(zip_file, version, source_url, manifest_file='manifest.json'):
    with zipfile.ZipFile(zip_file) as zf:
        meta = json.loads(zf.read('meta.json'))
    with open(zip_file, 'rb') as f:
        checksum = hashlib.md5(f.read()).hexdigest()

    if meta['version'] != version:
        print(f"::warning::meta.json version {meta['version']} does not match release tag {version}; using the tag")

    with open(manifest_file, 'r') as f:
        manifest = json.load(f)
    update(manifest, meta, version, source_url, checksum)
    with open(manifest_file, 'w') as f:
        json.dump(manifest, f, indent=4)


if __name__ == '__main__':
    main(*sys.argv[1:])
