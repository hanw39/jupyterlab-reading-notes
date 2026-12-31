"""Authenticated API for local PDF reading notes."""
import asyncio
from ipaddress import ip_address
from pathlib import Path

from jupyter_core.paths import jupyter_data_dir
from jupyter_server.auth.decorator import authorized
from jupyter_server.base.handlers import APIHandler
from jupyter_server.utils import url_path_join
from tornado import web
from .storage import Conflict, Database
from .installer import DictionaryInstaller
from .vocabulary import Vocabulary


class LocalAPI(APIHandler):
    auth_resource = "contents"

    def initialize(self, database):
        self.database = database

    async def prepare(self):
        await super().prepare()
        if not ip_address(self.request.remote_ip).is_loopback:
            raise web.HTTPError(403)
        self.set_header("Cache-Control", "no-store")


class DictionaryAPI(LocalAPI):
    @web.authenticated
    @authorized
    async def get(self):
        self.finish(self.database.status())

    @web.authenticated
    @authorized
    async def put(self):
        if len(self.request.body) > 256 or self.get_json_body() != {'op': 'install'}:
            raise web.HTTPError(400, reason="Invalid install request")
        self.finish(self.database.status(start=True))


class VocabularyAPI(LocalAPI):
    @web.authenticated
    @authorized
    async def get(self):
        try:
            self.finish(await asyncio.to_thread(
                self.database.page, self.get_query_argument('q', '').strip(),
                self.get_query_argument('review', '0') == '1', int(self.get_query_argument('offset', '0'))))
        except ValueError:
            raise web.HTTPError(400, reason="Invalid wordbook query")

    @web.authenticated
    @authorized
    async def put(self):
        if len(self.request.body) > 16384:
            raise web.HTTPError(413)
        try:
            self.finish(await asyncio.to_thread(self.database.update, self.get_json_body()))
        except (ValueError, OverflowError, RecursionError):
            raise web.HTTPError(400, reason="Invalid wordbook request")


class NotesAPI(LocalAPI):
    @web.authenticated
    @authorized
    async def get(self, doc):
        if doc == 'status':
            self.finish(dict(instance=await asyncio.to_thread(self.database.instance)))
        else:
            self.finish(await asyncio.to_thread(self.database.read, doc))

    @web.authenticated
    @authorized
    async def put(self, doc):
        if doc == 'status':
            raise web.HTTPError(405)
        if len(self.request.body) > 32 * 1024 * 1024:
            raise web.HTTPError(413)
        try:
            result = await asyncio.to_thread(self.database.write, doc, self.get_json_body())
        except Conflict:
            raise web.HTTPError(409, reason="PDF annotations changed in another window")
        except (ValueError, OverflowError, RecursionError):
            raise web.HTTPError(400, reason="Invalid annotation data")
        self.finish(result)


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
