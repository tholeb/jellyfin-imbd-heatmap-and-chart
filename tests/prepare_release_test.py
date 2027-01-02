import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parent.parent
SCRIPT = ROOT / '.github/scripts/prepare_release.py'
BUILD_YAML = 'version: "1.0.5.0"\ntargetAbi: "10.11.0.0"\nframework: "net9.0"\nchangelog: |\n  - Old change\n'
PROPS = '<Version>1.0.5.0</Version>\n<AssemblyVersion>1.0.5.0</AssemblyVersion>\n<FileVersion>1.0.5.0</FileVersion>\n'


class PrepareReleaseTest(unittest.TestCase):
    def setUp(self):
        self.repo = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.repo)
        self.git('init', '-q')
        self.write(BUILD_YAML, PROPS)
        self.commit('chore: bump version to 1.0.5.0')
        self.git('tag', '1.0.5.0')

    def git(self, *args):
        # Without the developer's own settings, such as commit signing
        env = {**os.environ, 'GIT_CONFIG_GLOBAL': os.devnull}
        subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', *args], cwd=self.repo, env=env, check=True)

    def write(self, build_yaml, props):
        (self.repo / 'build.yaml').write_text(build_yaml)
        (self.repo / 'Directory.Build.props').write_text(props)

    def commit(self, subject):
        self.git('add', '-A')
        self.git('commit', '-q', '--allow-empty', '-m', subject)

    def prepare(self, released='1.0.5.0'):
        return subprocess.run([sys.executable, SCRIPT, released], cwd=self.repo, capture_output=True, text=True)

    def files(self):
        return (self.repo / 'build.yaml').read_text(), (self.repo / 'Directory.Build.props').read_text()

    def test_bumps_the_third_number_and_lists_what_users_notice(self):
        for subject in ('feat: add specials', 'refactor: split files', 'fix(chart)!: draw: every point', 'perf: cache files', 'ci: x'):
            self.commit(subject)
        self.assertEqual(self.prepare().stdout, '1.0.6.0\n')
        self.assertEqual(self.files(), (
            'version: "1.0.6.0"\ntargetAbi: "10.11.0.0"\nframework: "net9.0"\nchangelog: |\n'
            '  - Add specials\n  - Draw: every point\n  - Cache files\n',
            PROPS.replace('1.0.5.0', '1.0.6.0')))

    def test_does_nothing_without_changes_for_users(self):
        self.commit('docs: explain')
        self.assertEqual(self.prepare().stdout, '')
        self.assertEqual(self.files(), (BUILD_YAML, PROPS))

    def test_keeps_a_version_and_changelog_already_prepared_and_adds_later_changes(self):
        self.commit('feat: first')
        prepared = BUILD_YAML.replace('1.0.5.0', '1.1.0.0').replace('Old change', 'Edited by hand')
        self.write(prepared, PROPS.replace('1.0.5.0', '1.1.0.0'))
        self.commit('chore: bump version to 1.1.0.0')
        self.assertEqual(self.prepare().stdout, '1.1.0.0\n')
        self.assertEqual(self.files()[0], prepared)

        self.commit('fix: second')
        self.assertEqual(self.prepare().stdout, '1.1.0.0\n')
        self.assertEqual(self.files()[0], prepared + '  - Second\n')

    def test_rejects_versions_without_exactly_four_numbers(self):
        self.commit('feat: add')
        for version in ('1.0.5', '1.0.5.0.0', 'v1.0.5.0'):
            self.assertNotEqual(self.prepare(version).returncode, 0, version)
        self.assertEqual(self.files(), (BUILD_YAML, PROPS))


if __name__ == '__main__':
    unittest.main()
