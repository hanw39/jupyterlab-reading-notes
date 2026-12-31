"""Compatibility entry point for local builds."""
from pathlib import Path

from scripts.build_wheel import build


if __name__ == '__main__':
    try:
        print(build(Path(__file__).resolve().parent))
    except (OSError, KeyError, TypeError, ValueError, SyntaxError) as error:
        raise SystemExit(f'打包已停止，请检查文件并运行 npm run build 后重试。{error}')
