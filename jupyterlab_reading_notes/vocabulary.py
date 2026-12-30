"""Local English dictionary and per-user wordbook. No AI or network access."""
from contextlib import closing, contextmanager
import base64
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

def normalize(word):
    return " ".join(word.lower().replace("’", "'").replace("‑", "-").split())


def local_audio(word, lang):
    """Fallback for browsers without English voices, only for saved words."""
    if sys.platform != 'darwin':
        return dict(error='voice')
    if not isinstance(lang, str):
        raise ValueError
    voice = {'en-GB': 'Daniel', 'en-US': 'Samantha'}.get(lang)
    if not voice or not re.fullmatch(r"[a-z][a-z0-9 '.-]{0,95}", word):
        raise ValueError
    try:
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / 'speech.wav'
            subprocess.run(['/usr/bin/say', '-v', voice, '--file-format=WAVE',
                            '--data-format=LEI16@22050', '-o', str(output)],
                           input=word.encode(), timeout=8, check=True, stderr=subprocess.DEVNULL)
            audio = output.read_bytes()
            if len(audio) > 4096 and audio.startswith(b'RIFF'):
                return dict(audio=base64.b64encode(audio).decode('ascii'))
    except (OSError, subprocess.SubprocessError):
        pass
    return dict(error='voice')


# Short domain glosses supplement general-purpose dictionary entries.
TERMS = {
    "attention": "注意力", "self-attention": "自注意力", "embedding": "嵌入；嵌入向量",
    "embeddings": "嵌入向量", "token": "词元", "tokens": "词元", "tokenizer": "分词器",
    "tokenization": "分词", "gradient": "梯度", "tensor": "张量", "stride": "步长",
    "transformer": "基于注意力机制的模型架构", "backpropagation": "反向传播",
    "overfitting": "过拟合", "dropout": "随机失活", "batch": "批次", "epoch": "训练轮次",
    "loss": "损失", "learning rate": "学习率", "large language model": "大语言模型",
}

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


def validate_source(source):
    if not isinstance(source, dict):
        raise ValueError
    for key, size in dict(path=2048, cell=256, quote=128, left=64, right=64, context=600).items():
        if not isinstance(source.get(key), str) or len(source[key]) > size:
            raise ValueError
    if not source['cell'] or source.get('kind') not in ('pdf', 'notebook'):
        raise ValueError
    path = source['path']
    ext = '.pdf' if source['kind'] == 'pdf' else '.ipynb'
    if (not path.lower().endswith(ext) or any(p in ('', '.', '..') for p in path.split('/'))
            or any(c in path for c in ('\\', ':', '\0'))):
        raise ValueError
    for key in ('index', 'start'):
        if type(source.get(key)) is not int or not 0 <= source[key] < 2**31:
            raise ValueError


class Vocabulary:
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

    def lookup(self, source):
        validate_source(source)
        word = normalize(source['quote']).strip('.,!?;:()[]{}"“”‘\' ')
        if not re.fullmatch(r"[a-z][a-z0-9 '.-]{0,95}", word) or len(word.split()) > 8:
            return dict(error='invalid')
        if not self.dictionary.is_file():
            return dict(error='dictionary')
        with closing(sqlite3.connect(self.dictionary.as_uri()+'?mode=ro', uri=True)) as db:
            row = db.execute("SELECT phonetic,meaning,lemma FROM entries WHERE word=?", (word,)).fetchone()
        if not row and word not in TERMS:
            return dict(error='missing')
        phonetic, meaning, lemma = row or ('', '', '')
        if word in TERMS:
            meaning = ('[机器学习] ' + TERMS[word] + '\n' + meaning).strip()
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

    def page(self, query, review, offset):
        if not 0 <= offset <= 2**31 or len(query) > 128:
            raise ValueError
        where = ' WHERE review>=? AND (instr(word,?) OR instr(meaning,?))'
        args = (int(review), normalize(query), query)
        with self.connect() as db:
            total = db.execute('SELECT count(*) FROM words').fetchone()[0]
            count = db.execute('SELECT count(*) FROM words'+where, args).fetchone()[0]
            rows = db.execute('SELECT * FROM words'+where+' ORDER BY updated DESC LIMIT 40 OFFSET ?', (*args, offset))
            entries = []
            for row in rows:
                sources = db.execute('SELECT source FROM sources WHERE word=? ORDER BY updated DESC', (row['word'],))
                entries.append(dict(row, sources=[json.loads(s[0]) for s in sources]))
            return dict(entries=entries, total=total, count=count)

    def update(self, payload):
        if not isinstance(payload, dict):
            raise ValueError
        op = payload.get('op')
        if op == 'lookup':
            return self.lookup(payload.get('source'))
        word = payload.get('word')
        if not isinstance(word, str) or not word or len(word) > 96:
            raise ValueError
        if op == 'audio':
            with self.connect() as db:
                if not db.execute('SELECT 1 FROM words WHERE word=?', (word,)).fetchone():
                    raise ValueError
            return local_audio(word, payload.get('lang'))
        with self.connect() as db:
            if op == 'review' and type(payload.get('review')) is bool:
                db.execute('UPDATE words SET review=? WHERE word=?', (payload['review'], word))
            elif op == 'remove':
                db.execute('DELETE FROM words WHERE word=?', (word,))
            else:
                raise ValueError
            return dict(ok=True)
