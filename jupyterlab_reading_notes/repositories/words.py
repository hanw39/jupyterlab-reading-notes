from contextlib import closing, contextmanager
import json
import sqlite3
import time


SCHEMA = """
CREATE TABLE IF NOT EXISTS words(
    word TEXT PRIMARY KEY, phonetic TEXT, meaning TEXT, lemma TEXT,
    hits INTEGER DEFAULT 1, review INTEGER DEFAULT 0, updated INTEGER
);
CREATE TABLE IF NOT EXISTS sources(
    word TEXT REFERENCES words(word) ON DELETE CASCADE,
    path TEXT, cell TEXT, offset INTEGER, source TEXT, updated INTEGER,
    PRIMARY KEY(word,path,cell,offset)
);
"""


class WordRepository:
    def __init__(self, root):
        self.root = root
        self.dictionary = root / 'dictionary.sqlite3'

    @contextmanager
    def connect(self):
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        path = self.root / 'vocabulary.sqlite3'
        path.touch(mode=0o600, exist_ok=True)
        with closing(sqlite3.connect(path)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript(SCHEMA)
            yield db

    def definition(self, word):
        with closing(sqlite3.connect(self.dictionary.as_uri()+'?mode=ro', uri=True)) as db:
            return db.execute("SELECT phonetic,meaning,lemma FROM entries WHERE word=?", (word,)).fetchone()

    def record(self, word, phonetic, meaning, lemma, source):
        now = time.time_ns()
        with self.connect() as db:
            db.execute("""INSERT INTO words(word,phonetic,meaning,lemma,updated) VALUES(?,?,?,?,?)
                ON CONFLICT(word) DO UPDATE SET hits=hits+1, updated=excluded.updated,
                phonetic=excluded.phonetic, meaning=excluded.meaning, lemma=excluded.lemma""",
                (word, phonetic, meaning, lemma, now))
            db.execute('INSERT OR REPLACE INTO sources VALUES(?,?,?,?,?,?)',
                       (word, source['path'], source['cell'], source['start'], json.dumps(source), now))
            return dict(entry=dict(db.execute('SELECT * FROM words WHERE word=?', (word,)).fetchone()),
                        total=db.execute('SELECT count(*) FROM words').fetchone()[0])

    def page(self, query, normalized, review, offset):
        if not 0 <= offset <= 2**31 or len(query) > 128:
            raise ValueError
        where = ' WHERE review>=? AND (instr(word,?) OR instr(meaning,?))'
        args = (int(review), normalized, query)
        with self.connect() as db:
            total = db.execute('SELECT count(*) FROM words').fetchone()[0]
            count = db.execute('SELECT count(*) FROM words'+where, args).fetchone()[0]
            rows = db.execute('SELECT * FROM words'+where+' ORDER BY updated DESC LIMIT 40 OFFSET ?', (*args, offset))
            entries = []
            for row in rows:
                sources = db.execute('SELECT source FROM sources WHERE word=? ORDER BY updated DESC', (row['word'],))
                entries.append(dict(row, sources=[json.loads(s[0]) for s in sources]))
            return dict(entries=entries, total=total, count=count)

    def contains(self, word):
        with self.connect() as db:
            return db.execute('SELECT 1 FROM words WHERE word=?', (word,)).fetchone() is not None

    def review(self, word, review):
        with self.connect() as db:
            db.execute('UPDATE words SET review=? WHERE word=?', (review, word))

    def remove(self, word):
        with self.connect() as db:
            db.execute('DELETE FROM words WHERE word=?', (word,))
