"""Build an offline ECDICT index without modifying the personal wordbook."""
import argparse
import csv
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from jupyter_core.paths import jupyter_data_dir


from .vocabulary import normalize


def records(source):
    for row in csv.DictReader(source):
        word = normalize(row["word"])
        meaning = row["translation"].replace(r"\n", "\n").strip()
        if not word or not meaning or len(word) > 96:
            continue
        forms = dict(item.split(":", 1) for item in row["exchange"].split("/") if ":" in item)
        yield word, row["phonetic"], meaning, normalize(forms.get("0", ""))


def build(csv_file, root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=root, delete=False) as f:
        pending = Path(f.name)
    try:
        with closing(sqlite3.connect(pending)) as db, csv_file.open(encoding="utf-8-sig", newline="") as source:
            db.execute("CREATE TABLE entries(word TEXT PRIMARY KEY, phonetic TEXT, meaning TEXT, lemma TEXT) WITHOUT ROWID")
            db.executemany("INSERT OR IGNORE INTO entries VALUES (?,?,?,?)", records(source))
            count = db.execute("SELECT count(*) FROM entries").fetchone()[0]
            if not count:
                raise ValueError("No entries in CSV")
            db.commit()
        os.replace(pending, root / 'dictionary.sqlite3')
        return count
    finally:
        pending.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv', type=Path)
    args = parser.parse_args()
    print(build(args.csv, Path(jupyter_data_dir()) / 'reading-notes'), 'entries indexed')
