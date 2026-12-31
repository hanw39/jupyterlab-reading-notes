"""First-use ECDICT installer shared by all tabs on this Jupyter server."""
import hashlib
import http.client
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.request

from .import_dictionary import build

URL = ('https://raw.githubusercontent.com/skywind3000/ECDICT/'
       '39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv')
SIZE = 66_009_548
SHA256 = 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc'


class DictionaryInstaller:
    def __init__(self, root):
        self.root = root
        self.target = root / 'dictionary.sqlite3'
        self.lock = threading.Lock()
        self.worker = None
        self.state = dict(phase='idle')

    def status(self, start=False):
        with self.lock:
            if self.target.is_file():
                return dict(phase='ready')
            if start and not (self.worker and self.worker.is_alive()):
                self.state = dict(phase='downloading', percent=0)
                self.worker = threading.Thread(target=self._run, daemon=True)
                self.worker.start()
            return self.state.copy()

    def _report(self, phase, **details):
        with self.lock:
            self.state = dict(phase=phase, **details)

    def _download(self, dest):
        digest = hashlib.sha256()
        received = 0
        deadline = time.monotonic() + 600
        with urllib.request.urlopen(URL, timeout=30) as response, dest.open('wb') as out:
            while chunk := response.read(256 * 1024):
                if time.monotonic() > deadline:
                    raise TimeoutError
                received += len(chunk)
                if received > SIZE:
                    raise ValueError
                digest.update(chunk)
                out.write(chunk)
                self._report('downloading', percent=received * 100 // SIZE)
        if received != SIZE or digest.hexdigest() != SHA256:
            raise ValueError

    def _run(self):
        try:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=self.root, prefix='.ecdict-') as temp:
                folder = Path(temp)
                csv_file = folder / 'ecdict.csv'
                self._download(csv_file)
                self._report('indexing')
                build(csv_file, folder)
                # Publish the completed DB only if absent. A separate Jupyter
                # process or manual import may have won the race.
                publish = os.rename if os.name == 'nt' else os.link
                try:
                    publish(folder / 'dictionary.sqlite3', self.target)
                except FileExistsError:
                    if not self.target.is_file():
                        raise
            self._report('idle')  # status() checks for the installed file.
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError):
            self._report('failed', error='network')
        except ValueError:
            self._report('failed', error='integrity')
        except (OSError, sqlite3.Error):
            self._report('failed', error='storage')
        except Exception:
            self._report('failed', error='install')
