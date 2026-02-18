"""
Download SAM 2.1 hiera_tiny checkpoint (~150MB).
Run once before starting the server.
"""

import os
import urllib.request
import sys

CHECKPOINT_URL = "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt"
CHECKPOINT_DIR = os.path.join(os.path.dirname(__file__), "checkpoints")
CHECKPOINT_PATH = os.path.join(CHECKPOINT_DIR, "sam2.1_hiera_tiny.pt")


def download():
    os.makedirs(CHECKPOINT_DIR, exist_ok=True)

    if os.path.exists(CHECKPOINT_PATH):
        size_mb = os.path.getsize(CHECKPOINT_PATH) / (1024 * 1024)
        print(f"Checkpoint already exists: {CHECKPOINT_PATH} ({size_mb:.1f} MB)")
        return

    print(f"Downloading SAM 2.1 hiera_tiny checkpoint...")
    print(f"  URL: {CHECKPOINT_URL}")
    print(f"  Destination: {CHECKPOINT_PATH}")
    print()

    def progress_hook(block_num, block_size, total_size):
        downloaded = block_num * block_size
        if total_size > 0:
            pct = min(100, downloaded * 100 / total_size)
            mb_down = downloaded / (1024 * 1024)
            mb_total = total_size / (1024 * 1024)
            sys.stdout.write(f"\r  Progress: {pct:.1f}% ({mb_down:.1f} / {mb_total:.1f} MB)")
            sys.stdout.flush()

    try:
        urllib.request.urlretrieve(CHECKPOINT_URL, CHECKPOINT_PATH, reporthook=progress_hook)
        print()
        size_mb = os.path.getsize(CHECKPOINT_PATH) / (1024 * 1024)
        print(f"Download complete: {size_mb:.1f} MB")
    except Exception as e:
        print(f"\nDownload failed: {e}")
        if os.path.exists(CHECKPOINT_PATH):
            os.remove(CHECKPOINT_PATH)
        sys.exit(1)


if __name__ == "__main__":
    download()
