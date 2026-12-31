"""Build an offline ECDICT index without modifying the personal wordbook."""
import argparse
from pathlib import Path

from jupyter_core.paths import jupyter_data_dir

from .services.dictionary import build, records

__all__ = ["build", "records"]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv', type=Path)
    args = parser.parse_args()
    print(build(args.csv, Path(jupyter_data_dir()) / 'reading-notes'), 'entries indexed')
