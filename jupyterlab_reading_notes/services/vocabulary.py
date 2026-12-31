import base64
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from ..repositories.words import WordRepository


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
        self.words = WordRepository(root)

    def page(self, query, review, offset):
        return self.words.page(query, normalize(query), review, offset)

    def lookup(self, source):
        validate_source(source)
        word = normalize(source['quote']).strip('.,!?;:()[]{}"“”‘\' ')
        if not re.fullmatch(r"[a-z][a-z0-9 '.-]{0,95}", word) or len(word.split()) > 8:
            return dict(error='invalid')
        if not self.words.dictionary.is_file():
            return dict(error='dictionary')
        row = self.words.definition(word)
        if not row and word not in TERMS:
            return dict(error='missing')
        phonetic, meaning, lemma = row or ('', '', '')
        if word in TERMS:
            meaning = ('[机器学习] ' + TERMS[word] + '\n' + meaning).strip()
        return self.words.record(word, phonetic, meaning, lemma, source)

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
            if not self.words.contains(word):
                raise ValueError
            return local_audio(word, payload.get('lang'))
        if op == 'review' and type(payload.get('review')) is bool:
            self.words.review(word, payload['review'])
        elif op == 'remove':
            self.words.remove(word)
        else:
            raise ValueError
        return dict(ok=True)
