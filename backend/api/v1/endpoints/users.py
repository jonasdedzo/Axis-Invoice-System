"""
User management endpoints (admin only).
CRUD on the 'users' table in Supabase DB.
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr

from backend.core.auth import (
    CurrentUser,
    require_admin,
    hash_password,
    ROLE_ADMIN,
    ROLE_READ_ONLY,
)
from backend.core.logging import logger
from backend.db import db

router = APIRouter()

VALID_ROLES = {ROLE_ADMIN, ROLE_READ_ONLY}


class UserResponse(BaseModel):
    id: str
    email: str
    role: str
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class UserCreateRequest(BaseModel):
    email: EmailStr
    password: str
    role: str = ROLE_READ_ONLY


class UserUpdateRequest(BaseModel):
    role: Optional[str] = None
    password: Optional[str] = None


def _row_to_response(row: dict) -> UserResponse:
    return UserResponse(
        id=row["id"],
        email=row["email"],
        role=row.get("role", ROLE_READ_ONLY),
        created_at=row.get("created_at"),
        updated_at=row.get("updated_at"),
    )


@router.get("/", response_model=List[UserResponse])
async def list_users(current_user: CurrentUser = Depends(require_admin)):
    """List all platform users."""
    tbl = db.get_table("users")
    result = tbl.select("id, email, role, created_at, updated_at").order("created_at").execute()
    return [_row_to_response(r) for r in (result.data or [])]


@router.post("/", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def create_user(
    body: UserCreateRequest,
    current_user: CurrentUser = Depends(require_admin),
):
    """Create a new platform user (admin only)."""
    if body.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role. Must be: {', '.join(sorted(VALID_ROLES))}")
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    email = body.email.lower().strip()
    tbl = db.get_table("users")

    existing = tbl.select("id").eq("email", email).limit(1).execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="A user with this email already exists")

    result = tbl.insert({
        "email": email,
        "password_hash": hash_password(body.password),
        "role": body.role,
    }).execute()

    if not result.data:
        raise HTTPException(status_code=500, detail="Failed to create user")

    logger.info("User created: %s role=%s by %s", email, body.role, current_user.user_id)
    return _row_to_response(result.data[0])


@router.patch("/{user_id}", response_model=UserResponse)
async def update_user(
    user_id: str,
    body: UserUpdateRequest,
    current_user: CurrentUser = Depends(require_admin),
):
    """Update a user's role or password (admin only)."""
    if body.role is not None and body.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role. Must be: {', '.join(sorted(VALID_ROLES))}")
    if current_user.user_id == user_id and body.role is not None:
        raise HTTPException(status_code=400, detail="You cannot change your own role")

    tbl = db.get_table("users")
    updates: dict = {}

    if body.role is not None:
        updates["role"] = body.role
    if body.password is not None:
        if len(body.password) < 6:
            raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
        updates["password_hash"] = hash_password(body.password)

    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update")

    result = tbl.update(updates).eq("id", user_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="User not found")

    logger.info("User updated: %s fields=%s by %s", user_id, list(updates.keys()), current_user.user_id)
    return _row_to_response(result.data[0])


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: str,
    current_user: CurrentUser = Depends(require_admin),
):
    """Delete a user (admin only). Cannot delete yourself."""
    if current_user.user_id == user_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account")

    tbl = db.get_table("users")
    result = tbl.delete().eq("id", user_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="User not found")

    logger.info("User deleted: %s by %s", user_id, current_user.user_id)
