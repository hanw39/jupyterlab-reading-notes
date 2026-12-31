import base64
import csv
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[2]


class PackagingTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name in ('package.json', 'package-lock.json', 'wheel.py', 'tsconfig.json', 'pyproject.toml'):
            shutil.copyfile(ROOT / name, self.root / name)
        for directory in ('src', 'scripts'):
            shutil.copytree(ROOT / directory, self.root / directory)
        shutil.copytree(ROOT / 'jupyterlab_reading_notes', self.root / 'jupyterlab_reading_notes',
                        ignore=shutil.ignore_patterns('__pycache__'))

    def build(self, success=False):
        result = subprocess.run([sys.executable, 'wheel.py'], cwd=self.root, capture_output=True)
        self.assertEqual(result.returncode == 0, success, result.stderr)
        wheels = list(self.root.glob('*.whl'))
        self.assertEqual(len(wheels), int(success))
        if success:
            return wheels[0]

    def test_no_frontend(self):
        self.build()

    def test_incomplete_builds_and_record(self):
        target = self.root / 'dist'
        if not (ROOT / 'dist/.build.json').is_file():
            self.fail('Run npm run build before the packaging tests.')
        shutil.copytree(ROOT / 'dist', target)
        for path in [self.root / 'jupyterlab_reading_notes/services/installer.py',
                     self.root / 'src/features/annotations/service.ts', next(target.rglob('pdf.worker.js')),
                     next(target.rglob('remoteEntry.*.js'))]:
            with self.subTest(file=path.name):
                original = path.read_bytes()
                if path.name == 'service.ts':
                    path.write_bytes(original + b'// changed')
                else:
                    path.unlink()
                self.build()
                path.write_bytes(original)
        with zipfile.ZipFile(self.build(True)) as wheel:
            names = set(wheel.namelist())
            self.assertIn('jupyterlab_reading_notes/services/installer.py', names)
            self.assertTrue(any(k.endswith('/install.json') for k in names))
            meta = next(k for k in names if k.endswith('/package.json'))
            entry = json.loads(wheel.read(meta))['jupyterlab']['_build']['load']
            self.assertIn(meta.removesuffix('package.json') + entry, names)
            record = next(k for k in names if k.endswith('.dist-info/RECORD'))
            rows = list(csv.reader(io.StringIO(wheel.read(record).decode())))
            self.assertEqual(names, {row[0] for row in rows})
            for name, digest, size in rows:
                if name == record:
                    continue
                data = wheel.read(name)
                actual = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')
                self.assertEqual(digest, 'sha256=' + actual)
                self.assertEqual(len(data), int(size))
