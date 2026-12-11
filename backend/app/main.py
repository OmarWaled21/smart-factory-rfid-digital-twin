"""FastAPI application factory with zero-config SQLite startup and seeding."""

from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.repositories.factory_repo import SQLAlchemyFactoryRepository
from app.routes.factory import router as factory_router


def initialize_database() -> None:
    """Create database tables if missing and seed baseline factory data."""
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as session:
        repo = SQLAlchemyFactoryRepository(session)
        repo.seed_if_empty()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Application startup/shutdown lifecycle."""
    initialize_database()
    yield


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(factory_router)
    return app


app = create_app()
