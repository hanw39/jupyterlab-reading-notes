"""Register the authenticated reading notes APIs with Jupyter Server."""
from pathlib import Path

from jupyter_core.paths import jupyter_data_dir
from jupyter_server.utils import url_path_join

from .handlers.api import DictionaryAPI, NotesAPI, VocabularyAPI
from .repositories.notes import Database
from .services.installer import DictionaryInstaller
from .services.vocabulary import Vocabulary


def _jupyter_server_extension_points():
    return [{"module": __name__}]


def _load_jupyter_server_extension(server_app):
    app = server_app.web_app
    root = Path(jupyter_data_dir()) / "reading-notes"
    dictionary = url_path_join(app.settings['base_url'], 'api/reading-notes/v1/dictionary')
    app.add_handlers('.*$', [(dictionary, DictionaryAPI, dict(database=DictionaryInstaller(root)))])
    words = url_path_join(app.settings['base_url'], 'api/reading-notes/v1/vocabulary')
    app.add_handlers('.*$', [(words, VocabularyAPI, dict(database=Vocabulary(root)))])
    route = url_path_join(app.settings['base_url'], 'api/reading-notes/v1/(status|[a-f0-9]{64})')
    app.add_handlers('.*$', [(route, NotesAPI, dict(database=Database(root / 'notes.sqlite3')))])
