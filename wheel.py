"""Pack only verified JupyterLab resources and the server extension."""
import base64
import csv
import hashlib
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import zipfile

NAME = 'jupyterlab_reading_notes'
MODULES = ('__init__', 'storage', 'vocabulary', 'installer', 'import_dictionary')


def check(condition, message):
    if not condition:
        raise ValueError(message)


def frontend(root, package):
    dist = root / 'dist'
    manifest = json.loads((dist / '.build.json').read_text(encoding='utf-8'))
    inputs = {p.name for p in root.iterdir()
              if p.suffix in ('.js', '.mjs', '.cjs', '.css') and p.name != 'test.mjs'}
    inputs.update(('package.json', 'package-lock.json'))
    check(set(manifest['inputs']) == inputs, '前端源码清单有变动')
    for name in inputs:
        check(hashlib.sha256((root / name).read_bytes()).hexdigest() == manifest['inputs'][name],
              f'{name} 已修改')
    files = {}
    for name, digest in manifest['assets'].items():
        file = dist / name
        check(file.resolve().is_relative_to(dist.resolve()) and
              file.relative_to(dist).as_posix() == name and
              (name == 'package.json' or name.startswith('static/')), '资源路径无效')
        data = file.read_bytes()
        check(data and hashlib.sha256(data).hexdigest() == digest, f'资源不完整 {name}')
        files[name] = data
    meta = json.loads(files['package.json'])
    check(all(meta[k] == package[k] for k in ('name', 'version')), '前端版本不一致')
    entry = meta['jupyterlab']['_build']
    check(entry['extension'] == './extension' and
          re.fullmatch(r'static/remoteEntry\.[a-z0-9]+\.js', entry['load']) and
          entry['load'] in files, '缺少 JupyterLab 入口')
    pdf = 'static/pdfjs-' + package['dependencies']['pdfjs-dist'] + '/'
    for file in ('pdf.js', 'pdf.worker.js', 'LICENSE'):
        check(pdf + file in files, '缺少 PDF 资源 ' + file)
    for folder in ('cmaps', 'standard_fonts', 'wasm', 'iccs'):
        check(any(k.startswith(pdf + folder + '/') for k in files), '缺少 ' + folder)
    check('static/marked-LICENSE.txt' in files, '缺少 marked 许可文件')
    return files


def build(root):
    package = json.loads((root / 'package.json').read_text(encoding='utf-8'))
    version = package['version']
    base = f'{NAME}-{version}'
    info = base + '.dist-info/'
    data = base + '.data/data/'
    lab = data + 'share/jupyter/labextensions/' + package['name'] + '/'
    files = {lab + k: v for k, v in frontend(root, package).items()}
    files[lab + 'install.json'] = json.dumps({
        'packageManager': 'python', 'packageName': package['name'],
        'uninstallInstructions': 'pip uninstall ' + package['name']
    }).encode()
    for module in MODULES:
        name = f'{NAME}/{module}.py'
        source = (root / name).read_bytes()
        check(source.strip(), '缺少服务端代码 ' + name)
        compile(source, name, 'exec')
        files[name] = source
    files[data + f'etc/jupyter/jupyter_server_config.d/{NAME}.json'] = json.dumps(
        {'ServerApp': {'jpserver_extensions': {NAME: True}}}).encode()
    files[info + 'METADATA'] = (
        f'Metadata-Version: 2.1\nName: {NAME}\nVersion: {version}\n'
        'Summary: Reading notes and Codex for JupyterLab 4\n'
        'Requires-Python: >=3.10\nRequires-Dist: jupyterlab>=4.7,<5\n'
    ).encode()
    files[info + 'WHEEL'] = (
        b'Wheel-Version: 1.0\nGenerator: reading-notes\nRoot-Is-Purelib: true\nTag: py3-none-any\n'
    )
    record = io.StringIO()
    writer = csv.writer(record, lineterminator='\n')
    for name, contents in sorted(files.items()):
        digest = base64.urlsafe_b64encode(hashlib.sha256(contents).digest()).decode().rstrip('=')
        writer.writerow((name, 'sha256=' + digest, len(contents)))
    writer.writerow((info + 'RECORD', '', ''))
    files[info + 'RECORD'] = record.getvalue().encode()
    output = root / (base + '-py3-none-any.whl')
    with TemporaryDirectory(dir=root) as tmp:
        draft = Path(tmp) / output.name
        with zipfile.ZipFile(draft, 'w', zipfile.ZIP_DEFLATED) as archive:
            for path, contents in files.items():
                archive.writestr(path, contents)
        with zipfile.ZipFile(draft) as archive:
            check(archive.testzip() is None, '安装包校验失败')
        draft.replace(output)
    return output


if __name__ == '__main__':
    try:
        print(build(Path(__file__).resolve().parent))
    except (OSError, KeyError, TypeError, ValueError, SyntaxError) as error:
        raise SystemExit(f'打包已停止，请检查文件并运行 npm run build 后重试。{error}')
