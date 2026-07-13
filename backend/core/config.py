"""
Configuration management for environment variables
Loads all configuration from environment variables as specified in .env.example
"""
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import Optional
from pathlib import Path
import os


class Settings(BaseSettings):
    """Application settings loaded from environment variables"""
    
    # Supabase / Storage URL — used by storage_client.py for PDF storage
    SUPABASE_URL: str
    SUPABASE_SERVICE_ROLE_KEY: str
    SUPABASE_STORAGE_BUCKET: str = "pdfs"

    # Local PostgREST URL (bare host:port, no /rest/v1 suffix).
    # When set, db.py uses this for all DB queries instead of SUPABASE_URL.
    # Leave unset to fall back to Supabase (SUPABASE_URL + /rest/v1).
    DATABASE_URL: Optional[str] = None
    DATABASE_SERVICE_KEY: Optional[str] = None

    # Local file storage path for PDFs (fallback / cache)
    STORAGE_PATH: str = "./pdf_storage"
    
    # Microsoft Graph API Configuration
    GRAPH_TENANT_ID: str
    GRAPH_CLIENT_ID: str
    GRAPH_CLIENT_SECRET: str
    INVOICE_MAIL_ADDRESS: str
    
    # Cloud Run Configuration
    PORT: int = 8080
    HOST: str = "0.0.0.0"
    
    # Worker Settings
    MAX_EMAILS_PER_RUN: int = 5
    POLL_INTERVAL_MINUTES: int = 90
    ENABLE_BACKGROUND_POLLING: bool = False  # Set to False for Cloud Run with Cloud Scheduler
    
    # PDF Processing Settings
    MAX_PDF_SIZE_MB: int = 10
    SUPPORTED_EXTENSIONS: str = ".pdf"
    
    # Validation Settings
    PRICE_TOLERANCE_PERCENT: float = 5.0

    # Invoice approval: total cross-check tolerance (absolute difference in currency units)
    INVOICE_TOTAL_TOLERANCE: float = 0.01

    # CORS: comma-separated origins, or "*" for all
    CORS_ORIGINS: str = "https://ics.digicopy.me,http://localhost:3000,http://localhost:3001"
    
    # OpenAI Configuration
    # Accept both OPENAI_API_KEY and OPEN_API_KEY (typo variant in .env)
    OPENAI_API_KEY: Optional[str] = None

    # JWT secret for signing access tokens (required)
    JWT_SECRET: str = "ics-invoice-control-jwt-secret-key-2026"

    model_config = SettingsConfigDict(
        # Find .env file relative to this config.py file location
        # Check both backend/.env and project root .env
        env_file=[
            str(Path(__file__).parent.parent / ".env"),  # backend/.env (preferred)
            str(Path(__file__).parent.parent.parent / ".env"),  # project root .env (fallback)
        ],
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",  # Ignore extra fields like OPEN_API_KEY
    )
    
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        # Handle OPEN_API_KEY typo - check environment if OPENAI_API_KEY is None
        if self.OPENAI_API_KEY is None:
            self.OPENAI_API_KEY = os.getenv("OPEN_API_KEY") or os.getenv("OPENAI_API_KEY")


# Global settings instance
settings = Settings()

