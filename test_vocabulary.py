import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from jupyterlab_reading_notes.import_dictionary import build
from jupyterlab_reading_notes.vocabulary import Vocabulary

SOURCE = dict(kind='notebook', path='notes/1.ipynb', cell='a', index=1, quote='Embedding',
              start=2, left='A ', right=' example', context='A short example.')


class VocabularyTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = Vocabulary(self.root)
        self.csv = self.root/'words.csv'
        with self.csv.open('w', newline='') as output:
            writer = csv.writer(output)
            writer.writerow(['word','phonetic','translation','exchange'])
            writer.writerow(['embedding','test',r'包埋\n嵌入','0:embed/1:i'])
            writer.writerow(['example','','例子',''])
        self.assertEqual(build(self.csv, self.root), 2)

    def test_shared_and_deduplicated(self):
        self.assertEqual(self.db.lookup(SOURCE)['entry']['lemma'], 'embed')
        self.db.update(dict(op='review', word='embedding', review=True))
        item = self.db.lookup(dict(SOURCE, quote='embedding.'))['entry']
        self.assertEqual(item['hits'], 2)
        self.assertIn('包埋\n嵌入', item['meaning'])
        self.db.lookup(dict(SOURCE, cell='page', path='sample.pdf', kind='pdf'))
        self.db.lookup(dict(SOURCE, quote='example'))
        words = Vocabulary(self.root).page('嵌入', True, 0)
        self.assertEqual((words['total'],words['count']), (2,1))
        entry = words['entries'][0]
        self.assertEqual((entry['hits'], len(entry['sources'])), (3,2))
        self.assertEqual(entry['sources'][0]['path'], 'sample.pdf')
        self.db.update(dict(op='remove',word='embedding'))
        self.assertEqual(self.db.page('',True,0)['count'],0)
        self.assertEqual(self.db.page('EXAMPLE',False,0)['count'],1)
        self.assertFalse((self.root/'notes.sqlite3').exists())

    def test_missing_or_invalid(self):
        for word in ('未知', 'xxxx', 'a b c d e f g h i'):
            self.assertIn('error', self.db.lookup(dict(SOURCE,quote=word)))
        for key, value in [('cell', ''), ('index',-1), ('path','../secret.ipynb'), ('path','foo.js')]:
            with self.assertRaises(ValueError):
                self.db.lookup(dict(SOURCE, **{key:value}))
        self.assertEqual(self.db.page('',False,0)['total'],0)
        (self.root/'dictionary.sqlite3').unlink()
        self.assertEqual(self.db.lookup(SOURCE),{'error':'dictionary'})
