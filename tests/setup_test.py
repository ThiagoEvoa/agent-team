import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('agents_setup', ROOT / 'agents-setup.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)

ext_spec = importlib.util.spec_from_file_location('extensions_setup', ROOT / 'pi-extensions-setup.py')
extensions = importlib.util.module_from_spec(ext_spec)
ext_spec.loader.exec_module(extensions)


class SetupTests(unittest.TestCase):
    def test_source_link_to_destination_preserves_original(self):
        for links in (False, True):
            with self.subTest(links=links), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                src, dst = root / 'src', root / 'dst'
                src.mkdir(); dst.mkdir()
                target = dst / 'helper.py'
                target.write_text('original')
                (src / target.name).symlink_to(target)
                self.assertTrue(setup.sync_directory(src, dst, use_symlinks=links))
                self.assertEqual(target.read_text(), 'original')
                self.assertFalse(target.is_symlink())

    def test_invalid_source_preserves_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); src, dst = root / 'src', root / 'dst'
            src.mkdir(); dst.mkdir()
            (src / 'helper.py').symlink_to(root / 'missing')
            (dst / 'helper.py').write_text('original')
            self.assertFalse(setup.sync_directory(src, dst))
            self.assertEqual((dst / 'helper.py').read_text(), 'original')

    def test_copy_failure_preserves_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); src, dst = root / 'src', root / 'dst'
            src.mkdir(); dst.mkdir()
            (src / 'helper.py').write_text('new')
            (dst / 'helper.py').write_text('original')
            with patch.object(setup.shutil, 'copy2', side_effect=OSError('copy failed')):
                self.assertFalse(setup.sync_directory(src, dst))
            self.assertEqual((dst / 'helper.py').read_text(), 'original')

    def test_failed_replacement_restores_previous_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); src, dst = root / 'src', root / 'dst'
            src.mkdir(); dst.mkdir()
            (src / 'helper.py').write_text('new')
            (dst / 'helper.py').write_text('original')
            rename = Path.rename
            def fail_staged(path, target):
                if path.name == 'new': raise OSError('replacement failed')
                return rename(path, target)
            with patch.object(Path, 'rename', fail_staged):
                self.assertFalse(setup.sync_directory(src, dst))
            self.assertEqual((dst / 'helper.py').read_text(), 'original')

    def test_no_force_preserves_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); src, dst = root / 'src', root / 'dst'
            src.mkdir(); dst.mkdir()
            (src / 'helper.py').write_text('new')
            (dst / 'helper.py').write_text('original')
            self.assertTrue(setup.sync_directory(src, dst, force=False))
            self.assertEqual((dst / 'helper.py').read_text(), 'original')

    def test_extension_source_identity_and_failed_copy_preserve_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); source, target = root / 'source.ts', root / 'installed.ts'
            target.write_text('original')
            source.symlink_to(target)
            self.assertTrue(extensions.link_or_copy(source, target))
            self.assertEqual(target.read_text(), 'original')
            source.unlink(); source.write_text('new')
            with patch.object(extensions.shutil, 'copy2', side_effect=OSError('copy failed')):
                self.assertFalse(extensions.link_or_copy(source, target))
            self.assertEqual(target.read_text(), 'original')

    def test_extensions_full_install_repeated(self):
        for links in (False, True):
            with self.subTest(links=links), tempfile.TemporaryDirectory() as tmp:
                command = [sys.executable, str(ROOT / 'pi-extensions-setup.py'), '--target-dir', str(Path(tmp) / 'pi'), '--agents-target', str(Path(tmp) / 'agents'), '--store-in-agents']
                if links: command.append('--symlink')
                for _ in range(2):
                    result = subprocess.run(command, capture_output=True, text=True)
                    self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue((Path(tmp) / 'pi/agent-switcher.ts').is_file())
                for filename in ('tts.ts', 'tts/core.ts', 'tts/README.md'):
                    self.assertTrue((Path(tmp) / 'pi' / filename).is_file(), filename)

    def test_tts_selected_install_preserves_settings_in_all_modes(self):
        for links in (False, True):
            for store in (False, True):
                with self.subTest(links=links, store=store), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    target = root / 'pi/extensions'
                    target.mkdir(parents=True)
                    config = target.parent / 'tts.json'
                    saved = '{"enabled":true,"model":"personal-model","voice":"personal-voice"}\n'
                    config.write_text(saved)
                    (target / 'tts.ts').write_text('old extension')
                    command = [sys.executable, str(ROOT / 'pi-extensions-setup.py'),
                               '--target-dir', str(target), '--agents-target', str(root / 'agents'),
                               '--extensions', 'tts']
                    if links:
                        command.append('--symlink')
                    if store:
                        command.append('--store-in-agents')
                    for _ in range(2):
                        result = subprocess.run(command, capture_output=True, text=True)
                        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                        self.assertEqual(config.read_text(), saved)
                        for src, filename in extensions.EXTENSION_FILES['tts']:
                            installed = target / filename
                            self.assertEqual(installed.read_bytes(), (ROOT / src).read_bytes())
                            self.assertEqual(installed.is_symlink(), links or store)
                            if store:
                                self.assertTrue((root / 'agents/extension' / filename).is_file())
                        self.assertEqual(sorted(p.name for p in target.iterdir()), ['tts', 'tts.ts'])

    def test_pi_remote_selected_install_keeps_runtime_together_in_all_modes(self):
        for links in (False, True):
            for store in (False, True):
                with self.subTest(links=links, store=store), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    source = root / 'source'
                    relative = Path('compact-team/extension/pi-remote')
                    shutil.copytree(ROOT / relative, source / relative, ignore=shutil.ignore_patterns('node_modules'))
                    target = root / 'pi'
                    canonical = root / 'agents/extension' if store else None

                    def install_dependencies(command, *, cwd, check, timeout):
                        self.assertEqual(command[:3], ['/test/npm', 'ci', '--omit=dev'])
                        self.assertIn('--ignore-scripts', command)
                        self.assertTrue(check)
                        self.assertTrue((cwd / 'package-lock.json').is_file())
                        assets = cwd / 'node_modules/@xterm/xterm/lib'
                        assets.mkdir(parents=True)
                        (assets / 'xterm.mjs').write_text('test asset')

                    with patch.object(extensions.shutil, 'which', return_value='/test/npm'), \
                         patch.object(extensions.subprocess, 'run', side_effect=install_dependencies) as npm:
                        self.assertTrue(extensions.setup_extensions(source, target, ['pi-remote'], canonical, links))
                        npm.assert_called_once()
                        self.assertTrue(extensions.setup_extensions(source, target, ['pi-remote'], canonical, links, False))
                        npm.assert_called_once()

                    self.assertTrue((target / 'pi-remote.ts').is_file())
                    self.assertTrue((target / 'pi-remote/web/app.js').is_file())
                    self.assertTrue((target / 'pi-remote/node_modules/@xterm/xterm/lib/xterm.mjs').is_file())
                    self.assertEqual((target / 'pi-remote.ts').is_symlink(), links or store)
                    self.assertEqual((target / 'pi-remote').is_symlink(), links or store)
                    self.assertEqual((source / relative / 'pi-remote/node_modules').exists(), links)

    def test_pi_remote_failed_dependencies_leave_existing_install_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            entry = target / 'pi-remote.ts'
            runtime = target / 'pi-remote'
            runtime.mkdir()
            entry.write_text('installed entry')
            (runtime / 'server.ts').write_text('installed runtime')
            with patch.object(extensions.shutil, 'which', return_value='/test/npm'), \
                 patch.object(extensions.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'npm')):
                self.assertFalse(extensions.setup_extensions(ROOT, target, ['pi-remote']))
            self.assertEqual(entry.read_text(), 'installed entry')
            self.assertEqual((runtime / 'server.ts').read_text(), 'installed runtime')

    def test_extension_bundle_rolls_back_if_entry_replacement_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, target = root / 'source', root / 'target'
            for parent, value in ((source, 'new'), (target, 'existing')):
                (parent / 'support').mkdir(parents=True)
                (parent / 'support/runtime.ts').write_text(value)
                (parent / 'entry.ts').write_text(value)
            rename = Path.rename

            def fail_entry(path, destination):
                if path.name == 'new' and destination == target / 'entry.ts':
                    raise OSError('entry replacement failed')
                return rename(path, destination)

            files = [(source / name, target / name) for name in ('support', 'entry.ts')]
            with patch.object(Path, 'rename', fail_entry):
                self.assertFalse(extensions.place_extensions(files, False, True))
            self.assertEqual((target / 'support/runtime.ts').read_text(), 'existing')
            self.assertEqual((target / 'entry.ts').read_text(), 'existing')

    def test_recovered_scripts_compile(self):
        for path in (ROOT / 'scripts').glob('*.py'):
            self.assertFalse(path.is_symlink())
            compile(path.read_text(), str(path), 'exec')

    def test_full_install_copy_and_symlink_repeated(self):
        for links in (False, True):
            with self.subTest(links=links), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                command = [sys.executable, str(ROOT / 'agents-setup.py'), '--agents-target', str(root / 'agents'), '--pi-agent-target', str(root / 'pi')]
                if links: command.append('--symlink')
                for _ in range(2):
                    result = subprocess.run(command, capture_output=True, text=True)
                    self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue((root / 'agents/agents/firebase-agent.md').is_file())
                self.assertTrue((root / 'pi/scripts/orchestrate.py').is_file())
                self.assertTrue((root / 'pi/scripts/orchestrate.py').is_symlink())
                checked = subprocess.run(command + ['--check'], capture_output=True, text=True)
                self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)

    def test_scoped_install_and_read_only_drift_check(self):
        for links in (False, True):
            with self.subTest(links=links), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                command = [sys.executable, str(ROOT / 'agents-setup.py'),
                           '--agents-target', str(root / 'agents'), '--pi-agent-target', str(root / 'pi'),
                           '--only', 'agents/rust-senior-engineer.md', 'skills/rust-senior-workflow']
                missing = subprocess.run(command + ['--check'], capture_output=True, text=True)
                self.assertEqual(missing.returncode, 1)
                self.assertEqual(list(root.iterdir()), [])
                installed = subprocess.run(command + (['--symlink'] if links else []), capture_output=True, text=True)
                self.assertEqual(installed.returncode, 0, installed.stderr)
                self.assertFalse((root / 'pi').exists())
                self.assertEqual([p.name for p in (root / 'agents/agents').iterdir()], ['rust-senior-engineer.md'])
                current = subprocess.run(command + ['--check'], capture_output=True, text=True)
                self.assertEqual(current.returncode, 0, current.stderr)
                if not links:
                    resource = root / 'agents/skills/rust-senior-workflow/references/validation.md'
                    resource.write_text('stale')
                    drift = subprocess.run(command + ['--check'], capture_output=True, text=True)
                    self.assertEqual(drift.returncode, 1)
                    self.assertEqual(resource.read_text(), 'stale')
                    self.assertIn('Drift:', drift.stdout)

    def test_drift_check_detects_extra_nested_and_missing_resources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); src, dst = root / 'src', root / 'dst'
            (src / 'skill').mkdir(parents=True); (dst / 'skill').mkdir(parents=True)
            (src / 'skill/SKILL.md').write_text('same')
            (dst / 'skill/SKILL.md').write_text('same')
            # Unrelated installed top-level entries are outside the source's ownership.
            (dst / 'personal-skill').mkdir()
            self.assertTrue(setup.check_directory(src, dst))
            extra = dst / 'skill/old-reference.md'
            extra.write_text('removed from source')
            self.assertFalse(setup.check_directory(src, dst))
            extra.unlink()
            (dst / 'skill/SKILL.md').unlink()
            self.assertFalse(setup.check_directory(src, dst))

    def test_scoped_compact_board_install_uses_pi_prompt_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            agents = root / 'agents'
            pi = root / 'pi'
            env = {**os.environ, 'PI_CODING_AGENT_DIR': str(pi)}
            entries = ('agents/compact-orchestrator.md', 'agents/software-engineer.md',
                       'skills/software-engineer-workflow', 'prompts/implement-board.md')
            command = [sys.executable, str(ROOT / 'agents-setup.py'), '--agents-target', str(agents),
                       '--compact', '--only', *entries]
            unrelated = pi / 'prompts/custom.md'
            unrelated.parent.mkdir(parents=True)
            unrelated.write_text('personal prompt')

            install = subprocess.run(command, env=env, capture_output=True, text=True)
            self.assertEqual(install.returncode, 0, install.stdout + install.stderr)
            for entry in entries[:3]:
                self.assertTrue(setup.entries_match(ROOT / 'compact-team' / entry, agents / entry))
            prompt = pi / entries[3]
            self.assertEqual(prompt.read_bytes(), (ROOT / 'pi-config' / entries[3]).read_bytes())
            self.assertEqual(unrelated.read_text(), 'personal prompt')
            self.assertFalse((pi / 'scripts').exists())

            current = subprocess.run(command + ['--check'], env=env, capture_output=True, text=True)
            self.assertEqual(current.returncode, 0, current.stdout + current.stderr)
            prompt.write_text('stale')
            drift = subprocess.run(command + ['--check'], env=env, capture_output=True, text=True)
            self.assertEqual(drift.returncode, 1, drift.stdout + drift.stderr)
            self.assertEqual(prompt.read_text(), 'stale')

    def test_unknown_install_selector_fails_before_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for selector in ('skills/../agents', 'agents/..', 'skills/missing', '../agents-setup.py'):
                result = subprocess.run([sys.executable, str(ROOT / 'agents-setup.py'),
                                         '--agents-target', str(root / 'agents'),
                                         '--pi-agent-target', str(root / 'pi'), '--only', selector],
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertEqual(list(root.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
