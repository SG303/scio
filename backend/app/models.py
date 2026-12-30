from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.database import Base


def utc_now():
    """Return current UTC time (timezone-aware)."""
    return datetime.now(timezone.utc)


class Setting(Base):
    """Key-value settings storage"""

    __tablename__ = "settings"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(255), unique=True, nullable=False, index=True)
    value = Column(Text, nullable=True)


class AIModel(Base):
    __tablename__ = "ai_models"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)
    openrouter_id = Column(String(255), nullable=False, unique=True)
    description = Column(Text, nullable=True)
    is_enabled = Column(Boolean, default=True)
    # P5.3f: seeded default models can be replaced on re-seed without
    # touching user-added models
    is_default = Column(Boolean, default=False, server_default="0")
    created_at = Column(DateTime, default=utc_now)

    # Relationships
    test_configs = relationship("TestConfig", back_populates="ai_model")
    subjects = relationship("Subject", back_populates="ai_model")


class Subject(Base):
    """A subject/topic that groups related tests and flashcard decks"""

    __tablename__ = "subjects"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)

    # Default configuration for materials created within this subject
    ai_model_id = Column(Integer, ForeignKey("ai_models.id"), nullable=True)
    document_ids = Column(JSON, nullable=True)  # List of assigned document IDs
    # Output language of generated cards/questions; NULL = language of the material
    language = Column(String(50), nullable=True)

    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    # Relationships
    ai_model = relationship("AIModel", back_populates="subjects")
    test_configs = relationship("TestConfig", back_populates="subject")
    flashcard_decks = relationship("FlashcardDeck", back_populates="subject")
    lectures = relationship("Lecture", back_populates="subject")


class Lecture(Base):
    """Notes of one lecture, written in the editor (Markdown) inside a subject.

    Images live on disk under ``<uploads>/lectures/<id>/`` and are referenced
    from the Markdown by URL.
    """

    __tablename__ = "lectures"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    content = Column(Text, nullable=False, default="")
    # Text right before the last AI formatting, so it can be compared/restored
    original_content = Column(Text, nullable=True)
    formatted_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    subject = relationship("Subject", back_populates="lectures")


class Document(Base):
    __tablename__ = "documents"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    doc_type = Column(String(50), nullable=False)  # exam_objectives, study_guide, example_questions
    content = Column(Text, nullable=True)  # Extracted text content
    file_path = Column(String(500), nullable=True)  # Original file path
    file_name = Column(String(255), nullable=True)
    # Chapter documents split from a book: the book they come from and their
    # PDF page range (pages only for PDFs). The book itself is kept.
    parent_document_id = Column(Integer, ForeignKey("documents.id"), nullable=True, index=True)
    page_start = Column(Integer, nullable=True)
    page_end = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)


class TestConfig(Base):
    __tablename__ = "test_configs"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    num_questions = Column(Integer, nullable=False, default=10)
    num_choices = Column(Integer, nullable=False, default=4)
    ai_model_id = Column(Integer, ForeignKey("ai_models.id"), nullable=False)
    document_ids = Column(JSON, nullable=False)  # List of document IDs to use as context
    lecture_ids = Column(JSON, nullable=True)  # Lecture notes used as context
    is_template = Column(Boolean, default=False)  # Whether this config is a reusable template
    custom_prompt = Column(Text, nullable=True)  # Optional custom prompt for test generation
    language = Column(String(50), nullable=True)  # NULL = language of the material
    subject_id = Column(
        Integer, ForeignKey("subjects.id"), nullable=True, index=True
    )  # Optional subject grouping
    created_at = Column(DateTime, default=utc_now)

    # Relationships
    ai_model = relationship("AIModel", back_populates="test_configs")
    # Referential integrity: deleting a config must delete its tests (and,
    # via Test.questions, their questions) — SQLite has foreign_keys=OFF,
    # so without the ORM cascade the children would linger with dangling
    # config_id.
    tests = relationship("Test", back_populates="config", cascade="all, delete-orphan")
    subject = relationship("Subject", back_populates="test_configs")


class Test(Base):
    __tablename__ = "tests"

    id = Column(Integer, primary_key=True, index=True)
    config_id = Column(Integer, ForeignKey("test_configs.id"), nullable=False, index=True)
    status = Column(String(50), default="generated")  # generated, in_progress, completed
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    score = Column(Integer, nullable=True)  # Percentage score
    total_questions = Column(Integer, nullable=False)
    correct_answers = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=utc_now)

    # Relationships
    config = relationship("TestConfig", back_populates="tests")
    questions = relationship("Question", back_populates="test", cascade="all, delete-orphan")


class Question(Base):
    __tablename__ = "questions"

    id = Column(Integer, primary_key=True, index=True)
    test_id = Column(Integer, ForeignKey("tests.id"), nullable=False, index=True)
    question_number = Column(Integer, nullable=False)
    question_text = Column(Text, nullable=False)
    choices = Column(JSON, nullable=False)  # List of choice objects
    correct_answer = Column(Integer, nullable=False)  # Index of correct choice
    explanation = Column(Text, nullable=True)
    user_answer = Column(Integer, nullable=True)  # Index of user's answer
    is_correct = Column(Boolean, nullable=True)

    # Relationships
    test = relationship("Test", back_populates="questions")


# ============== Flashcard Models ==============


class FlashcardDeck(Base):
    """A collection of flashcards with generation config"""

    __tablename__ = "flashcard_decks"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)

    # Generation configuration (mirrors TestConfig pattern)
    ai_model_id = Column(Integer, ForeignKey("ai_models.id"), nullable=True)
    document_ids = Column(JSON, nullable=True)  # List of source document IDs
    lecture_ids = Column(JSON, nullable=True)  # Lecture notes used as context
    custom_prompt = Column(Text, nullable=True)
    language = Column(String(50), nullable=True)  # NULL = language of the material
    subject_id = Column(
        Integer, ForeignKey("subjects.id"), nullable=True, index=True
    )  # Optional subject grouping

    # Settings
    new_cards_per_day = Column(Integer, default=20)  # Daily limit for new cards
    # Order of new cards: "created" (oldest first) or "random" (shuffled per day)
    new_card_order = Column(String(20), nullable=False, default="created", server_default="created")

    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    # Relationships
    ai_model = relationship("AIModel")
    cards = relationship("Flashcard", back_populates="deck", cascade="all, delete-orphan")
    study_sessions = relationship(
        "StudySession", back_populates="deck", cascade="all, delete-orphan"
    )
    subject = relationship("Subject", back_populates="flashcard_decks")


class Flashcard(Base):
    """Individual flashcard with spaced repetition data"""

    __tablename__ = "flashcards"

    id = Column(Integer, primary_key=True, index=True)
    deck_id = Column(Integer, ForeignKey("flashcard_decks.id"), nullable=False, index=True)

    # Content
    front = Column(Text, nullable=False)  # Question/prompt
    back = Column(Text, nullable=False)  # Answer

    # SM-2 Spaced Repetition Fields
    state = Column(String(20), default="new")  # 'new', 'learning', 'review', 'relearning'
    easiness_factor = Column(Float, default=2.5)  # EF, minimum 1.3
    interval_days = Column(Integer, default=0)  # Current interval in days
    repetitions = Column(Integer, default=0)  # Consecutive correct reviews
    next_review_at = Column(DateTime, nullable=True, index=True)  # When card is due

    # Learning phase tracking (for 'learning' and 'relearning' states)
    learning_step = Column(Integer, default=0)  # Current step in learning sequence

    # Source tracking (for test integration)
    source_type = Column(String(50), nullable=True)  # 'ai_generated', 'from_test', 'manual'
    source_question_id = Column(Integer, ForeignKey("questions.id"), nullable=True)

    # Stored AI explanation from the study view; cleared when front or back
    # change. material: 'used', 'too_large' or 'none' (explained without it)
    ai_explanation = Column(Text, nullable=True)
    ai_explanation_material = Column(String(20), nullable=True)

    created_at = Column(DateTime, default=utc_now)
    last_reviewed_at = Column(DateTime, nullable=True)

    # Relationships
    deck = relationship("FlashcardDeck", back_populates="cards")
    reviews = relationship("FlashcardReview", back_populates="card", cascade="all, delete-orphan")
    source_question = relationship("Question")


class FlashcardReview(Base):
    """Record of each review for analytics"""

    __tablename__ = "flashcard_reviews"

    id = Column(Integer, primary_key=True, index=True)
    card_id = Column(Integer, ForeignKey("flashcards.id"), nullable=False, index=True)
    # A review belongs to exactly one optional study session. Persisting this
    # relation prevents overlapping sessions of the same deck from sharing
    # their completion statistics.
    session_id = Column(Integer, ForeignKey("study_sessions.id"), nullable=True, index=True)

    rating = Column(Integer, nullable=False)  # 1=Again, 2=Hard, 3=Good, 4=Easy
    time_taken_ms = Column(Integer, nullable=True)  # How long user took to answer

    # Snapshot of card state at review time (for analytics)
    state_before = Column(String(20), nullable=True)
    interval_before = Column(Integer, nullable=True)

    reviewed_at = Column(DateTime, default=utc_now, index=True)

    # Random id from the client, so a retried or replayed rating is stored
    # once (unique index ix_flashcard_reviews_client_review_id; NULL for
    # old rows and clients that send none)
    client_review_id = Column(String(64), nullable=True, unique=True, index=True)

    # Relationships
    card = relationship("Flashcard", back_populates="reviews")
    session = relationship("StudySession", back_populates="reviews")


class StudySession(Base):
    """Track study sessions for streaks and analytics"""

    __tablename__ = "study_sessions"

    id = Column(Integer, primary_key=True, index=True)
    deck_id = Column(Integer, ForeignKey("flashcard_decks.id"), nullable=True)  # Null = mixed decks
    # Mixed session: the selected deck IDs (deck_id is then NULL)
    deck_ids = Column(JSON, nullable=True)

    started_at = Column(DateTime, default=utc_now)
    completed_at = Column(DateTime, nullable=True)

    # Session stats
    cards_reviewed = Column(Integer, default=0)
    cards_again = Column(Integer, default=0)  # Rating 1
    cards_hard = Column(Integer, default=0)  # Rating 2
    cards_good = Column(Integer, default=0)  # Rating 3
    cards_easy = Column(Integer, default=0)  # Rating 4
    total_time_ms = Column(Integer, default=0)

    # Session persistence for resume functionality
    cards_studied_json = Column(
        Text, nullable=True
    )  # JSON array of card IDs reviewed in this session
    new_cards_reviewed_today = Column(
        Integer, default=0
    )  # Count of new cards reviewed today (for daily limit)
    study_date = Column(Date, nullable=True)  # Date of session (for daily limit tracking)

    # Relationships
    deck = relationship("FlashcardDeck", back_populates="study_sessions")
    # Referential integrity: deleting a session must delete its reviews
    # (foreign_keys=OFF means the rows would linger with dangling session_id).
    reviews = relationship(
        "FlashcardReview", back_populates="session", cascade="all, delete-orphan"
    )


class User(Base):
    """The one account. The fixed ID lets only one of two setups win."""

    __tablename__ = "users"
    __table_args__ = (CheckConstraint("id = 1", name="ck_users_single"),)

    id = Column(Integer, primary_key=True)
    username = Column(String(32), nullable=False)
    password_hash = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    last_login_at = Column(DateTime, nullable=True)


class AuthSession(Base):
    """A signed-in browser. The ID is the SHA-256 of the token in its cookie."""

    __tablename__ = "auth_sessions"

    id = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    expires_at = Column(DateTime, nullable=False)


class ApiKey(Base):
    """A key with which another program reads from Scio. Only its hash is stored."""

    __tablename__ = "api_keys"

    id = Column(Integer, primary_key=True)
    name = Column(String(60), nullable=False)
    key_hash = Column(String(64), nullable=False, unique=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    last_used_at = Column(DateTime, nullable=True)
