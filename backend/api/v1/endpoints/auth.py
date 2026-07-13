"""
Auth endpoints: login, signup, current user.
All user data lives in the 'users' table in Supabase DB.
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr

from backend.core.auth import (
    CurrentUser,
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
    ROLE_READ_ONLY,
)
from backend.core.logging import logger
from backend.db import db

router = APIRouter()


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class SignupRequest(BaseModel):
    email: EmailStr
    password: str


class AuthResponse(BaseModel):
    token: str
    user: "CurrentUserResponse"


class CurrentUserResponse(BaseModel):
    user_id: str
    role: str
    email: Optional[str] = None


@router.post("/login", response_model=AuthResponse)
async def login(body: LoginRequest):
    """Authenticate with email and password, returns JWT."""
    tbl = db.get_table("users")
    result = (
        tbl.select("id,email,role,password_hash")
        .eq("email", body.email.lower().strip())
        .limit(1)
        .execute()
    )

    if not result.data:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user_row = result.data[0]
    if not verify_password(body.password, user_row.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_access_token(
        user_id=user_row["id"],
        email=user_row["email"],
        role=user_row.get("role", ROLE_READ_ONLY),
    )
    return AuthResponse(
        token=token,
        user=CurrentUserResponse(
            user_id=user_row["id"],
            role=user_row.get("role", ROLE_READ_ONLY),
            email=user_row["email"],
        ),
    )


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def signup(body: SignupRequest):
    """Create a new account. New users get read_only role by default."""
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    email = body.email.lower().strip()
    tbl = db.get_table("users")

    existing = tbl.select("id").eq("email", email).limit(1).execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="A user with this email already exists")

    pw_hash = hash_password(body.password)
    insert_result = tbl.insert({
        "email": email,
        "password_hash": pw_hash,
        "role": ROLE_READ_ONLY,
    }).execute()

    if not insert_result.data:
        raise HTTPException(status_code=500, detail="Failed to create user")

    user_row = insert_result.data[0]
    token = create_access_token(
        user_id=user_row["id"],
        email=user_row["email"],
        role=user_row.get("role", ROLE_READ_ONLY),
    )
    return AuthResponse(
        token=token,
        user=CurrentUserResponse(
            user_id=user_row["id"],
            role=user_row.get("role", ROLE_READ_ONLY),
            email=user_row["email"],
        ),
    )


@router.get("/me", response_model=CurrentUserResponse)
async def get_me(current_user: CurrentUser = Depends(get_current_user)):
    """Return current user from JWT."""
    return CurrentUserResponse(
        user_id=current_user.user_id,
        role=current_user.role,
        email=current_user.email,
    )
