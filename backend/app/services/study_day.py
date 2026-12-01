"""
Study days: the local calendar day, starting at STUDY_DAY_ROLLOVER_HOUR.

A review at 01:30 still belongs to the previous study day, so late-night
sessions count for the evening they started in. The time zone comes from the
TZ environment variable (IANA name); without it, or with an invalid name,
study days run in UTC. All datetimes stored in SQLite are naive UTC: write
them through to_utc() and read them through as_utc().
"""

import logging
from datetime import date, datetime, time, timedelta, timezone, tzinfo
from functools import lru_cache
from zoneinfo import ZoneInfo

from app.config import get_settings

logger = logging.getLogger(__name__)

STUDY_DAY_ROLLOVER_HOUR = 4


def as_utc(dt: datetime | None) -> datetime | None:
    """Read side: SQLite returns naive datetimes that are stored as UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def to_utc(dt: datetime) -> datetime:
    """Write side: convert an aware datetime to UTC before storing or binding it."""
    return dt.astimezone(timezone.utc)


def resolve_timezone(name: str) -> tzinfo:
    """IANA zone for `name`; UTC (with a warning) if empty or unknown."""
    name = (name or "").strip().lstrip(":")
    if not name:
        return timezone.utc
    try:
        return ZoneInfo(name)
    # KeyError: unknown zone (ZoneInfoNotFoundError); ValueError: paths such
    # as "../x"; OSError: e.g. a name too long for the file system
    except (KeyError, ValueError, OSError) as exc:
        logger.warning("Unknown time zone TZ=%r (%s); study days use UTC", name, exc)
        return timezone.utc


@lru_cache
def study_timezone() -> tzinfo:
    """The configured study time zone (resolved once)."""
    return resolve_timezone(get_settings().tz)


def study_day(dt: datetime) -> date:
    """The study day a moment belongs to (naive values count as UTC)."""
    local = as_utc(dt).astimezone(study_timezone())
    return (local - timedelta(hours=STUDY_DAY_ROLLOVER_HOUR)).date()


def study_day_start(day: date) -> datetime:
    """Start of a study day (rollover hour, local time) as aware UTC."""
    local = datetime.combine(day, time(STUDY_DAY_ROLLOVER_HOUR), tzinfo=study_timezone())
    return local.astimezone(timezone.utc)


def study_days_between(earlier: datetime, later: datetime) -> int:
    """Whole study days from `earlier` to `later`."""
    return (study_day(later) - study_day(earlier)).days
