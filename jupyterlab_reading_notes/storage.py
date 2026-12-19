"""SQLite storage for a local, single-user Jupyter installation."""
from contextlib import closing
from pathlib import Path
import json
import math
import re
import sqlite3
import uuid

SCHEMA = """
CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS documents(
    hash TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0,
    position TEXT
);
CREATE TABLE IF NOT EXISTS notes(
    hash TEXT NOT NULL,
    id TEXT NOT NULL,
    page INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY(hash,id)
);
-- Remember IDs even after deletion. A second browser can contain stale copies.
CREATE TABLE IF NOT EXISTS seen(hash TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(hash,id));
"""


class Conflict(Exception):
    pass


def require(ok):
    if not ok:
        raise ValueError("Invalid PDF note data")


def encode(obj):
    return json.dumps(obj, allow_nan=False, ensure_ascii=False, separators=(',', ':'))


def page_index(n):
    return type(n) is int and 0 <= n < 10_000_000


def validate(doc, payload):
    require(isinstance(payload, dict))
    mode = payload.get('op')
    require(mode in ('migrate', 'save'))
    if 'position' in payload:
        pos = payload['position']
        require(isinstance(pos, dict) and page_index(pos.get('index')))
        require(pos.get('cellId') == f"{doc}-{pos['index']}")
        x = pos.get('fraction')
        require(type(x) in (int, float) and 0 <= x <= 1 and math.isfinite(x))
    require('position' in payload or 'pages' in payload)
    if 'pages' not in payload:
        return
    if mode == 'save':
        require(type(payload.get('revision')) is int and payload['revision'] >= 0)
    ids, pages = set(), set()
    require(isinstance(payload['pages'], list))
    for pair in payload['pages']:
        require(isinstance(pair, list) and len(pair) == 2)
        page, notes = pair
        require(page_index(page) and page not in pages and isinstance(notes, list))
        pages.add(page)
        for note in notes:
            require(isinstance(note, dict))
            require(all(isinstance(note.get(k), str) for k in ('id','quote','body','left','right')))
            require(0 < len(note['id']) <= 256 and note['id'] not in ids and note['quote'])
            ids.add(note['id'])
            require(type(note.get('start')) is int and note['start'] >= 0)
            require(note.get('color') in ('gold','mint','blue','rose','line'))
            require(isinstance(note.get('replies'), list))
            require(all(isinstance(r, dict) and isinstance(r.get('text'), str)
                        for r in note['replies']))
    encode(payload)


class Database:
    def __init__(self, path):
        self.path = Path(path)

    def connect(self):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not self.path.exists():
            self.path.touch(mode=0o600, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=8)
        try:
            if not db.execute('PRAGMA user_version').fetchone()[0]:
                db.executescript(SCHEMA)
                with db:
                    db.execute("INSERT OR IGNORE INTO metadata VALUES('instance',?)", (uuid.uuid4().hex,))
                    db.execute("PRAGMA user_version=1")
            return db
        except Exception:
            db.close()
            raise

    def instance(self):
        with closing(self.connect()) as db:
            return db.execute("SELECT value FROM metadata WHERE key='instance'").fetchone()[0]

    def read(self, doc):
        require(re.fullmatch('[a-f0-9]{64}', doc))
        with closing(self.connect()) as db, db:
            db.execute("BEGIN")
            record = db.execute("SELECT revision, position FROM documents WHERE hash=?", (doc,)).fetchone()
            pages = {}
            for page, data in db.execute("SELECT page,data FROM notes WHERE hash=? ORDER BY page,rowid", (doc,)):
                pages.setdefault(page, []).append(json.loads(data))
            return dict(revision=record[0] if record else 0,
                        position=json.loads(record[1]) if record and record[1] else None,
                        pages=list(map(list, pages.items())))

    def write(self, doc, payload):
        require(re.fullmatch('[a-f0-9]{64}', doc))
        validate(doc, payload)
        migrate = payload['op'] == 'migrate'
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("INSERT OR IGNORE INTO documents(hash) VALUES(?)", (doc,))
            rev, pos = db.execute("SELECT revision,position FROM documents WHERE hash=?", (doc,)).fetchone()
            added = 0
            if 'pages' in payload:
                if not migrate:
                    if payload['revision'] != rev:
                        raise Conflict()
                    db.execute("DELETE FROM notes WHERE hash=?", (doc,))
                for page, notes in payload['pages']:
                    for note in notes:
                        key = (doc, note['id'])
                        fresh = db.execute("INSERT OR IGNORE INTO seen VALUES(?,?)", key).rowcount
                        if migrate and not fresh:
                            continue
                        db.execute("INSERT INTO notes VALUES(?,?,?,?)", (*key, page, encode(note)))
                        added += 1
                if not migrate or added:
                    rev += 1
                    db.execute("UPDATE documents SET revision=? WHERE hash=?", (rev, doc))
            if 'position' in payload and (not migrate or pos is None):
                db.execute("UPDATE documents SET position=? WHERE hash=?", (encode(payload['position']), doc))
            return dict(revision=rev, added=added)
