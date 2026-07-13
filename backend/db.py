"""
Supabase PostgREST HTTP client — drop-in replacement for supabase_client.py.

Uses the Supabase REST API (PostgREST) over HTTP with the service role key,
so NO direct database password is needed. Existing service code needs only an
import change:

    # Before
    from backend.supabase_client import supabase_client
    tbl = supabase_client.get_table("invoices")
    result = tbl.select("*").eq("id", some_id).limit(1).execute()
    rows = result.data

    # After
    from backend.db import db
    tbl = db.get_table("invoices")
    result = tbl.select("*").eq("id", some_id).limit(1).execute()
    rows = result.data

Only the import line changes — every downstream `.select()`, `.eq()`, `.insert()`,
`.update()`, `.delete()`, `.order()`, `.limit()`, `.range()`, `.single()`,
`.in_()`, `.neq()`, `.gte()`, `.lte()`, `.ilike()`, `.is_()` call is supported.
"""
from __future__ import annotations

import json
from typing import Any, Dict, List, Optional

import httpx

from backend.core.config import settings
from backend.core.logging import logger

# ── helpers ────────────────────────────────────────────────────────────────

class _Result:
    """Mimics Supabase execute() result: .data  (list of dicts)."""
    __slots__ = ("data", "count")

    def __init__(self, data: Optional[List[Dict[str, Any]]] = None, count: int = 0):
        self.data = data or []
        self.count = count


def _json_serial(obj: Any) -> str:
    """JSON serializer for objects not serializable by default json code."""
    from datetime import date, datetime
    from uuid import UUID
    from decimal import Decimal
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if isinstance(obj, UUID):
        return str(obj)
    if isinstance(obj, Decimal):
        return float(obj)
    raise TypeError(f"Type {type(obj)} not serializable")


# ── Query builder ──────────────────────────────────────────────────────────

class _QueryBuilder:
    """
    Chainable query builder that translates Supabase-style calls into
    Supabase PostgREST HTTP requests.

    Supported operations (all return self for chaining):
        .select(columns)
        .insert(row_or_rows)
        .update(data)
        .delete()
        .eq(col, val)
        .neq(col, val)
        .in_(col, values)
        .gte(col, val)
        .lte(col, val)
        .ilike(col, pattern)
        .is_(col, val)        — for IS NULL / IS NOT NULL
        .order(col, desc=False)
        .limit(n)
        .range(start, end)    — inclusive on both ends, like Supabase
        .single()             — returns first row only

    Terminal:
        .execute() -> _Result
    """

    def __init__(self, base_url: str, headers: Dict[str, str], table: str):
        self._base_url = base_url
        self._headers = headers
        self._table = table
        self._op: str = "select"  # select | insert | update | delete
        self._columns: str = "*"
        self._filters: List[str] = []  # PostgREST filter query params
        self._order_clauses: List[str] = []
        self._limit_val: Optional[int] = None
        self._offset_val: Optional[int] = None
        self._insert_data: Optional[Any] = None
        self._update_data: Optional[Dict] = None
        self._single_mode: bool = False

    # ── operation starters ──

    def select(self, columns: str = "*") -> "_QueryBuilder":
        self._op = "select"
        self._columns = columns
        return self

    def insert(self, data: Any) -> "_QueryBuilder":
        self._op = "insert"
        self._insert_data = data
        return self

    def update(self, data: Dict[str, Any]) -> "_QueryBuilder":
        self._op = "update"
        self._update_data = data
        return self

    def delete(self) -> "_QueryBuilder":
        self._op = "delete"
        return self

    # ── filters (PostgREST syntax) ──

    def eq(self, col: str, val: Any) -> "_QueryBuilder":
        self._filters.append(f"{col}=eq.{val}")
        return self

    def neq(self, col: str, val: Any) -> "_QueryBuilder":
        self._filters.append(f"{col}=neq.{val}")
        return self

    def in_(self, col: str, values: List[Any]) -> "_QueryBuilder":
        if not values:
            # Empty list → impossible filter
            self._filters.append(f"{col}=in.()")
        else:
            csv = ",".join(str(v) for v in values)
            self._filters.append(f"{col}=in.({csv})")
        return self

    def gte(self, col: str, val: Any) -> "_QueryBuilder":
        self._filters.append(f"{col}=gte.{val}")
        return self

    def lte(self, col: str, val: Any) -> "_QueryBuilder":
        self._filters.append(f"{col}=lte.{val}")
        return self

    def ilike(self, col: str, pattern: str) -> "_QueryBuilder":
        self._filters.append(f"{col}=ilike.{pattern}")
        return self

    def is_(self, col: str, val: Any) -> "_QueryBuilder":
        if val is None:
            self._filters.append(f"{col}=is.null")
        else:
            self._filters.append(f"{col}=is.{val}")
        return self

    # ── ordering / pagination ──

    def order(self, col: str, desc: bool = False, ascending: Optional[bool] = None) -> "_QueryBuilder":
        if ascending is not None:
            desc = not ascending
        direction = "desc" if desc else "asc"
        self._order_clauses.append(f"{col}.{direction}")
        return self

    def limit(self, n: int) -> "_QueryBuilder":
        self._limit_val = n
        return self

    def range(self, start: int, end: int) -> "_QueryBuilder":
        self._offset_val = start
        self._limit_val = end - start + 1
        return self

    def single(self) -> "_QueryBuilder":
        self._single_mode = True
        self._limit_val = 1
        return self

    # ── build & execute ──

    def _build_url(self) -> str:
        return f"{self._base_url}/{self._table}"

    def _build_params(self) -> List[tuple]:
        params: List[tuple] = []
        if self._op == "select":
            params.append(("select", self._columns))
        if self._order_clauses:
            # Deduplicate order clauses in case the same object is reused across calls
            seen: list = []
            for c in self._order_clauses:
                if c not in seen:
                    seen.append(c)
            params.append(("order", ",".join(seen)))
        if self._limit_val is not None:
            params.append(("limit", str(self._limit_val)))
        if self._offset_val is not None:
            params.append(("offset", str(self._offset_val)))
        return params

    def _parse_filters(self) -> List[tuple]:
        """Convert filter list to query param tuples.
        Uses a list (not dict) so multiple conditions on the same column
        are preserved — e.g. invoice_date >= X AND invoice_date <= Y.
        """
        result: List[tuple] = []
        for f in self._filters:
            key, val = f.split("=", 1)
            result.append((key, val))
        return result

    def execute(self) -> _Result:
        url = self._build_url()
        params = self._build_params() + self._parse_filters()
        headers = dict(self._headers)

        try:
            if self._op == "select":
                return self._exec_select(url, params, headers)
            elif self._op == "insert":
                return self._exec_insert(url, params, headers)
            elif self._op == "update":
                return self._exec_update(url, params, headers)
            elif self._op == "delete":
                return self._exec_delete(url, params, headers)
            else:
                raise ValueError(f"Unknown operation: {self._op}")
        except httpx.HTTPStatusError as e:
            logger.error(f"PostgREST error [{self._op}] {self._table}: {e.response.status_code} {e.response.text}")
            raise
        except Exception as e:
            logger.error(f"DB request error [{self._op}] {self._table}: {e}")
            raise

    def _exec_select(self, url: str, params: List[tuple], headers: Dict) -> _Result:
        resp = httpx.get(url, params=params, headers=headers, timeout=30)
        resp.raise_for_status()
        rows = resp.json()
        if self._single_mode:
            if isinstance(rows, list):
                return _Result(data=rows[:1] if rows else [], count=len(rows))
            return _Result(data=[rows] if rows else [], count=1 if rows else 0)
        return _Result(data=rows if isinstance(rows, list) else [rows], count=len(rows) if isinstance(rows, list) else 1)

    def _exec_insert(self, url: str, params: List[tuple], headers: Dict) -> _Result:
        data = self._insert_data
        if isinstance(data, dict):
            data = [data]
        if not data:
            return _Result()
        headers["Content-Type"] = "application/json"
        headers["Prefer"] = "return=representation"
        body = json.dumps(data, default=_json_serial)
        resp = httpx.post(url, content=body, headers=headers, timeout=30)
        resp.raise_for_status()
        rows = resp.json()
        if not isinstance(rows, list):
            rows = [rows]
        return _Result(data=rows, count=len(rows))

    def _exec_update(self, url: str, params: List[tuple], headers: Dict) -> _Result:
        if not self._update_data:
            return _Result()
        headers["Content-Type"] = "application/json"
        headers["Prefer"] = "return=representation"
        body = json.dumps(self._update_data, default=_json_serial)
        resp = httpx.patch(url, params=params, content=body, headers=headers, timeout=30)
        resp.raise_for_status()
        rows = resp.json()
        if not isinstance(rows, list):
            rows = [rows] if rows else []
        return _Result(data=rows, count=len(rows))

    def _exec_delete(self, url: str, params: List[tuple], headers: Dict) -> _Result:
        headers["Prefer"] = "return=representation"
        resp = httpx.delete(url, params=params, headers=headers, timeout=30)
        resp.raise_for_status()
        rows = resp.json()
        if not isinstance(rows, list):
            rows = [rows] if rows else []
        return _Result(data=rows, count=len(rows))


# ── Database client ────────────────────────────────────────────────────────

class DatabaseClient:
    """
    Drop-in replacement for SupabaseClient.

    Uses Supabase PostgREST REST API with the service role key.

    Public API:
        db.get_table("invoices")  → _QueryBuilder
        db.get_storage()          → returns storage bucket name (for compat)
    """

    def __init__(self):
        # Use DATABASE_URL (local PostgREST) if set, otherwise Supabase
        if settings.DATABASE_URL:
            self._base_url = settings.DATABASE_URL.rstrip("/")
            key = settings.DATABASE_SERVICE_KEY or settings.SUPABASE_SERVICE_ROLE_KEY
            logger.info("Database client: using local PostgREST at %s", self._base_url)
        else:
            self._base_url = settings.SUPABASE_URL.rstrip("/") + "/rest/v1"
            key = settings.SUPABASE_SERVICE_ROLE_KEY
            logger.info("Database client: using Supabase at %s", self._base_url)

        self._headers = {
            "apikey": key,
            "Authorization": f"Bearer {key}",
        }
        logger.info("Database client (PostgREST HTTP) initialised")

    def get_table(self, table_name: str) -> _QueryBuilder:
        return _QueryBuilder(self._base_url, self._headers, table_name)

    def get_storage(self):
        """Compat helper — returns the storage bucket name."""
        return settings.SUPABASE_STORAGE_BUCKET

    def close(self):
        """No-op for HTTP client (no persistent pool to close)."""
        logger.info("Database client closed (HTTP, no-op)")


# Global database client instance — use this everywhere
db = DatabaseClient()
