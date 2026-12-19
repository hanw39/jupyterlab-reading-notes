import base64,hashlib,zipfile,pathlib,json
from pathlib import Path
name='jupyterlab_reading_notes'
v=json.loads(Path('package.json').read_text())['version']
base=name+'-'+v
dist=base+'.dist-info/'
files={dist+'METADATA':f'Metadata-Version: 2.1\nName: {name}\nVersion: {v}\nSummary: Reading notes and Codex for JupyterLab 4\nRequires-Dist: jupyterlab>=4.7,<5\n'.encode(),dist+'WHEEL':b'Wheel-Version: 1.0\nGenerator: reading-notes\nRoot-Is-Purelib: true\nTag: py3-none-any\n'}
for f in Path(name).glob('*.py'):
 files[str(f)]=f.read_bytes()
files[base+'.data/data/etc/jupyter/jupyter_server_config.d/'+name+'.json']=json.dumps(
 {'ServerApp':{'jpserver_extensions':{name:True}}}).encode()
for f in Path('dist').rglob('*'):
 if f.is_file(): files[base+'.data/data/share/jupyter/labextensions/jupyterlab-reading-notes/'+str(f.relative_to('dist'))]=f.read_bytes()
rec=''.join(f"{k},sha256={base64.urlsafe_b64encode(hashlib.sha256(v).digest()).decode().rstrip('=')},{len(v)}\n" for k,v in files.items())
files[dist+'RECORD']=(rec+dist+'RECORD,,\n').encode()
with zipfile.ZipFile(base+'-py3-none-any.whl','w',zipfile.ZIP_DEFLATED) as z:
 for k,data in files.items():z.writestr(k,data)
