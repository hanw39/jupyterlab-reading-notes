import hashlib
import io
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import URLError

from jupyterlab_reading_notes.services import installer
from jupyterlab_reading_notes.vocabulary import Vocabulary
from tests.integration.test_vocabulary import SOURCE


class InstallerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.job = installer.DictionaryInstaller(self.root)
        self.csv = 'word,phonetic,translation,exchange\nembedding,test,嵌入,0:embed\n'.encode()
        limits = patch.multiple(installer, SIZE=len(self.csv),
                                SHA256=hashlib.sha256(self.csv).hexdigest())
        limits.start()
        self.addCleanup(limits.stop)
        network = patch('urllib.request.urlopen', return_value=io.BytesIO(self.csv))
        self.download = network.start()
        self.addCleanup(network.stop)

    def wait(self):
        self.job.worker.join(5)
        self.assertFalse(self.job.worker.is_alive())
        return self.job.status()

    def test_opt_in_and_single_download(self):
        gate = threading.Event()
        self.download.side_effect = lambda *a, **kw: gate.wait(3) and io.BytesIO(self.csv)
        db = Vocabulary(self.root)
        self.assertEqual(self.job.status()['phase'], 'idle')
        self.assertEqual(db.lookup(SOURCE)['error'], 'dictionary')
        self.download.assert_not_called()
        for _ in range(4):
            self.assertEqual(self.job.status(start=True)['phase'], 'downloading')
        self.assertFalse(self.job.target.exists())
        gate.set()
        self.assertEqual(self.wait()['phase'], 'ready')
        self.assertEqual(db.lookup(SOURCE)['entry']['hits'], 1)
        self.assertEqual(self.job.status(start=True)['phase'], 'ready')
        self.download.assert_called_once_with(installer.URL, timeout=30)

    def test_failures_cleanup_and_retry(self):
        personal = self.root / 'vocabulary.sqlite3'
        personal.write_bytes(b'personal')
        self.download.side_effect = [URLError('offline'), io.BytesIO(b'x'),
                                     io.BytesIO(b'x'*len(self.csv)), io.BytesIO(self.csv+b'x'),
                                     io.BytesIO(self.csv)]
        for error in ['network','integrity','integrity','integrity']:
            self.job.status(start=True)
            self.assertEqual(self.wait(), {'phase':'failed','error':error})
            self.assertEqual(list(self.root.iterdir()), [personal])
        self.job.status(start=True)
        self.assertEqual(self.wait()['phase'], 'ready')
        self.assertEqual(personal.read_bytes(), b'personal')

    def test_existing_or_concurrent_install_kept(self):
        def race(*args, **kwargs):
            self.job.target.write_bytes(b'other install')
            return io.BytesIO(self.csv)
        self.download.side_effect = race
        self.job.status(start=True)
        self.assertEqual(self.wait()['phase'], 'ready')
        self.assertEqual(self.job.target.read_bytes(), b'other install')
        new = installer.DictionaryInstaller(self.root)
        self.assertEqual(new.status(start=True)['phase'], 'ready')
        self.download.assert_called_once()
