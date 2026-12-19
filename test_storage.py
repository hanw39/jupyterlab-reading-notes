from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from jupyterlab_reading_notes.storage import Database, Conflict

DOC = 'a'*64
POS = dict(index=2, cellId=DOC+'-2', fraction=.375)
ORIGINAL = dict(id='original', start=1, quote='词元', left='一', right='二', body='原记录',
                color='mint', replies=[dict(text='保存的解答',mode='citation',chat='a.chat')])

class StorageTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Database(Path(tmp.name)/'reader'/'notes.sqlite3')
        self.payload = dict(op='migrate',pages=[[2,[ORIGINAL]]],position=POS)

    def test_roundtrip_and_delete(self):
        self.assertEqual(self.db.write(DOC,self.payload)['added'],1)
        other = Database(self.db.path)
        self.assertEqual(other.read(DOC),dict(revision=1,pages=self.payload['pages'],position=POS))
        self.assertEqual(self.db.path.stat().st_mode & 0o077,0)
        self.assertEqual(other.instance(),self.db.instance())
        self.assertFalse(other.read('b'*64)['pages'])
        self.assertEqual(other.write(DOC,self.payload)['added'],0)
        other.write(DOC,dict(op='save',revision=1,pages=[]))
        self.assertEqual(self.db.write(DOC,self.payload)['added'],0)
        self.assertFalse(self.db.read(DOC)['pages'])

    def test_merge_and_validate(self):
        self.db.write(DOC,self.payload)
        other = dict(ORIGINAL,id='other')
        self.db.write(DOC,dict(op='migrate',pages=[[3,[dict(ORIGINAL,body='过时'),other]]],position=dict(POS,fraction=.2)))
        before = self.db.read(DOC)
        self.assertEqual(before['pages'],[[2,[ORIGINAL]],[3,[other]]])
        self.assertEqual(before['position'],POS)
        for bad in [dict(pages=[[-1,[ORIGINAL]]]),dict(pages=[[0,[ORIGINAL,ORIGINAL]]]),
                    dict(position=dict(POS,cellId='invalid')),dict(position=dict(POS,fraction=2))]:
            with self.assertRaises(ValueError):
                self.db.write(DOC,dict(self.payload,**bad))
        self.assertEqual(before,self.db.read(DOC))

    def test_concurrent(self):
        self.db.write(DOC,self.payload)
        def edit(i):
            try:
                Database(self.db.path).write(DOC,dict(op='save',revision=1,pages=[[2,[dict(ORIGINAL,body=str(i))]]]))
                return 1
            except Conflict:
                return 0
        with ThreadPoolExecutor(max_workers=6) as pool:
            self.assertEqual(sum(pool.map(edit,range(6))),1)
        self.db.write(DOC,dict(op='save',position=dict(POS,fraction=.9)))
        self.assertEqual(self.db.read(DOC)['revision'],2)
        self.assertEqual(self.db.read(DOC)['position']['fraction'],.9)

if __name__=='__main__':
    unittest.main()
