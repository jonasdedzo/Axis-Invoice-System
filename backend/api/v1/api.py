"""
Main API router setup for versioning
Combines all v1 endpoints into a single router
"""
from fastapi import APIRouter
from backend.api.v1.endpoints import invoice, validation, auth, pricerecords, users

# Create main API router for v1
api_router = APIRouter()

# Include endpoint routers
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(users.router, prefix="/users", tags=["users"])
api_router.include_router(invoice.router, prefix="/invoices", tags=["invoices"])
api_router.include_router(validation.router, prefix="/validation", tags=["validation"])
api_router.include_router(pricerecords.router, prefix="/pricerecords", tags=["pricerecords"])

