"""
Local filesystem storage client — drop-in replacement for Supabase Storage.

Stores files under  /app/backend/tmp/uploads/<bucket>/<path>
(the tmp/uploads directory is volume-mounted on the host so files survive restarts).

Provides the same API surface as the old Supabase HTTP client:
    storage.upload(path, content, file_options={...})
    storage.download(path)  -> bytes
    storage.remove([path, ...])
    storage.list(prefix="")  -> list of dicts with "name" key
    storage.get_public_url(path) -> str
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.core.config import settings
from backend.core.logging import logger

# Base directory inside the container — volume-mounted so files persist
_BASE_DIR = Path(os.environ.get("LOCAL_STORAGE_DIR", "/app/backend/tmp/uploads"))


class _BucketStorage:
    """Mimics supabase_client.client.storage.from_(bucket_name)"""

    def __init__(self, bucket: str):
        self._bucket = bucket
        self._bucket_dir = _BASE_DIR / bucket
        self._bucket_dir.mkdir(parents=True, exist_ok=True)

    def _abs(self, path: str) -> Path:
        """Resolve a relative storage path to an absolute local path."""
        return self._bucket_dir / Path(path.lstrip("/"))

    # ── write ──────────────────────────────────────────────────────────────

    def upload(
        self,
        path: str,
        content: bytes,
        file_options: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        dest = self._abs(path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)
        logger.info(
            "Stored file locally: %s/%s (%d bytes)", self._bucket, path, len(content)
        )
        return {"Key": f"{self._bucket}/{path}"}

    # ── read ───────────────────────────────────────────────────────────────

    def download(self, path: str) -> bytes:
        src = self._abs(path)
        if not src.exists():
            raise FileNotFoundError(
                f"File not found in local storage: {self._bucket}/{path}"
            )
        data = src.read_bytes()
        logger.debug(
            "Read file from local storage: %s/%s (%d bytes)",
            self._bucket, path, len(data),
        )
        return data

    # ── delete ─────────────────────────────────────────────────────────────

    def remove(self, paths: List[str]) -> None:
        for p in paths:
            target = self._abs(p)
            if target.exists():
                target.unlink()
                logger.info("Deleted local file: %s/%s", self._bucket, p)
            else:
                logger.warning(
                    "Delete skipped — file not found: %s/%s", self._bucket, p
                )

    # ── list ───────────────────────────────────────────────────────────────

    def list(self, prefix: str = "") -> List[Dict[str, str]]:
        search_dir = self._bucket_dir / prefix if prefix else self._bucket_dir
        if not search_dir.exists():
            return []
        return [{"name": f.name} for f in search_dir.iterdir() if f.is_file()]

    # ── URL ────────────────────────────────────────────────────────────────

    def get_public_url(self, path: str) -> str:
        """Return a URL served by GET /api/v1/storage/{bucket}/{path}."""
        base = "http://167.99.94.234:8080"
        return f"{base}/api/v1/storage/{self._bucket}/{path}"


class StorageClient:
    """
    Drop-in replacement for the old Supabase StorageClient.

    storage_client.get_storage()         → bucket from SUPABASE_STORAGE_BUCKET
    storage_client.get_pdfs_storage()    → "pdfs" bucket
    storage_client.from_(bucket)         → arbitrary bucket
    """

    def __init__(self):
        logger.info(
            "Local filesystem storage client initialised (base: %s)", _BASE_DIR
        )

    def get_storage(self) -> _BucketStorage:
        return _BucketStorage(settings.SUPABASE_STORAGE_BUCKET)

    def get_pdfs_storage(self) -> _BucketStorage:
        return _BucketStorage("pdfs")

    def from_(self, bucket: str) -> _BucketStorage:
        return _BucketStorage(bucket)


# Global instance
storage_client = StorageClient()
