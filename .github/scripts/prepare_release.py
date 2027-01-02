"""Sets the next version and its changelog in build.yaml and Directory.Build.props.

Prints the next version, or nothing when no change since the last release matters to users.

Usage: prepare_release.py LAST_RELEASED_VERSION
"""
import pathlib
import re
import subprocess
import sys

BUILD_YAML = pathlib.Path('build.yaml')
PROPS = pathlib.Path('Directory.Build.props')
CHANGELOG = re.compile(r'^changelog: \|\n((?:  .*\n)*)', re.MULTILINE)
# Conventional commits that users notice
USER_CHANGE = re.compile(r'(?:feat|fix|perf)(?:\([^)]*\))?!?: (.+)')


def parse_version(text):
    if not re.fullmatch(r'\d+(\.\d+){3}', text):
        sys.exit(f'Versions have exactly four numbers, unlike {text}')
    return tuple(map(int, text.split('.')))


def git(*args):
    return subprocess.run(['git', *args], check=True, capture_output=True, text=True).stdout


def changes_since(commit):
    subjects = git('log', '--no-merges', '--reverse', '--format=%s', f'{commit}..HEAD').splitlines()
    matches = filter(None, map(USER_CHANGE.fullmatch, subjects))
    return ''.join(f'  - {m[1][0].upper()}{m[1][1:]}\n' for m in matches)


def main(released):
    build_yaml = BUILD_YAML.read_text()
    current = re.search(r'^version: "(.+)"$', build_yaml, re.MULTILINE)[1]
    major, minor, patch, _ = parse_version(released)

    if parse_version(current) > parse_version(released):
        # Already prepared, maybe by hand: keep it, and only add what came later
        version = current
        changelog = CHANGELOG.search(build_yaml)[1] + changes_since(git('log', '-1', '--format=%H', '--', BUILD_YAML.name).strip())
    else:
        version = f'{major}.{minor}.{patch + 1}.0'
        changelog = changes_since(released)
    if not changelog:
        return

    build_yaml = CHANGELOG.sub(lambda _: f'changelog: |\n{changelog}', build_yaml)
    BUILD_YAML.write_text(re.sub(r'^version: ".+"$', f'version: "{version}"', build_yaml, flags=re.MULTILINE))
    PROPS.write_text(re.sub(r'(<(?:Assembly|File)?Version>).+?(</)', rf'\g<1>{version}\g<2>', PROPS.read_text()))
    print(version)


if __name__ == '__main__':
    main(*sys.argv[1:])
