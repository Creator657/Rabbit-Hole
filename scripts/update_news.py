import hashlib
import html
import json
import re
import shutil
import time
import urllib.request
import urllib.error
import xml.etree.ElementTree as ET

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo


# ============================================================
# RABBIT HOLE MASTER COLLECTOR — CONFIGURATION
# ============================================================

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

SOURCES_FILE = DATA / "sources.json"
NEWS_FILE = DATA / "news.json"
FACTS_FILE = DATA / "facts.json"
STATUS_FILE = DATA / "source_status.json"

HISTORY = DATA / "history"
ERROR_LOG = HISTORY / "master-error-log.txt"

STATE_FILE = DATA / ".collector_state.json"
ERROR_STATE_FILE = DATA / ".error_state.json"

TIMEZONE = ZoneInfo("America/Los_Angeles")

MAX_STORIES = 240
MAX_WORKERS = 12
FEED_TIMEOUT = 15
MAX_FEED_BYTES = 4_000_000
ERROR_RETENTION_DAYS = 15

USER_AGENT = "RabbitHoleNewsCollector/2.0"


# ============================================================
# GENERAL HELPERS
# ============================================================

def now_local():
    return datetime.now(TIMEZONE)


def now_utc():
    return datetime.now(timezone.utc)


def timestamp():
    return now_local().isoformat(timespec="seconds")


def date_label(value=None):
    value = value or now_local()
    return value.strftime("%m/%d/%Y")


def folder_names():
    return [
        "today",
        "1-days-ago",
        "2-days-ago",
        "3-days-ago",
        "4-days-ago",
        "5-days-ago",
    ]


def load_json(path, default):
    try:
        with path.open("r", encoding="utf-8") as file:
            return json.load(file)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")

    with temporary.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
        file.write("\n")

    temporary.replace(path)


def append_text(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)

    with path.open("a", encoding="utf-8") as file:
        file.write(content)


def clean_text(value):
    if not value:
        return ""

    value = html.unescape(str(value))
    value = re.sub(
        r"<script.*?</script>",
        " ",
        value,
        flags=re.I | re.S,
    )
    value = re.sub(
        r"<style.*?</style>",
        " ",
        value,
        flags=re.I | re.S,
    )
    value = re.sub(r"<[^>]+>", " ", value)
    value = re.sub(r"\s+", " ", value)

    return value.strip()


def local_name(tag):
    return tag.rsplit("}", 1)[-1].lower()


def make_id(value):
    return hashlib.sha256(
        str(value).encode("utf-8")
    ).hexdigest()[:16]


def parse_date(value):
    if not value:
        return ""

    try:
        parsed = parsedate_to_datetime(value)

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(timezone.utc).isoformat()

    except (TypeError, ValueError, OverflowError):
        pass

    try:
        parsed = datetime.fromisoformat(
            value.replace("Z", "+00:00")
        )

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(timezone.utc).isoformat()

    except (TypeError, ValueError, OverflowError):
        return ""


def child_text(element, names):
    wanted = {name.lower() for name in names}

    for child in element.iter():
        if child is element:
            continue

        if local_name(child.tag) in wanted and child.text:
            value = child.text.strip()

            if value:
                return value

    return ""


# ============================================================
# IMAGE EXTRACTION
# ============================================================

class ImageFinder(HTMLParser):
    def __init__(self):
        super().__init__()
        self.image_url = ""

    def handle_starttag(self, tag, attrs):
        if tag.lower() != "img" or self.image_url:
            return

        attributes = dict(attrs)

        self.image_url = (
            attributes.get("src")
            or attributes.get("data-src")
            or attributes.get("data-original")
            or ""
        )


def find_image(element, description=""):
    image_url = ""

    for item in element.iter():
        tag = local_name(item.tag)

        if tag in ("thumbnail", "content"):
            image_url = (
                item.attrib.get("url")
                or item.attrib.get("href")
                or ""
            )

        elif tag == "enclosure":
            media_type = item.attrib.get("type", "")

            if media_type.startswith("image/"):
                image_url = item.attrib.get("url", "")

        if image_url:
            break

    if not image_url and description:
        finder = ImageFinder()

        try:
            finder.feed(description)
            image_url = finder.image_url
        except Exception:
            pass

    if image_url.startswith("//"):
        image_url = "https:" + image_url

    if not image_url.startswith(("http://", "https://")):
        return ""

    return image_url


# ============================================================
# RSS AND ATOM PARSING
# ============================================================

def get_article_link(element):
    for item in element.iter():
        if local_name(item.tag) != "link":
            continue

        href = item.attrib.get("href", "").strip()

        if href:
            relation = item.attrib.get("rel", "alternate")

            if relation in ("alternate", ""):
                return href

        if item.text and item.text.strip():
            return item.text.strip()

    return ""


def parse_feed(content, publisher):
    root = ET.fromstring(content)
    stories = []

    for element in root.iter():
        if local_name(element.tag) not in ("item", "entry"):
            continue

        title = clean_text(
            child_text(element, ["title"])
        )

        link = get_article_link(element)

        description = child_text(
            element,
            [
                "encoded",
                "description",
                "summary",
                "content",
            ],
        )

        if not title or not link:
            continue

        summary = clean_text(description)

        if len(summary) > 900:
            summary = summary[:897].rsplit(" ", 1)[0] + "..."

        published = child_text(
            element,
            [
                "published",
                "pubdate",
                "updated",
                "date",
                "issued",
            ],
        )

        topic = publisher.get("category", "general")

        stories.append({
            "id": make_id(link),
            "title": title,
            "summary": summary,
            "source_name": publisher.get(
                "name",
                "Unknown source",
            ),
            "source_id": publisher.get("id", ""),
            "source_url": link,
            "publisher_url": publisher.get("website", ""),
            "published_at": parse_date(published),
            "image_url": find_image(element, description),
            "topic": topic,
            "category": topic,
            "editorial_score": 0,
        })

    return stories


# ============================================================
# TOPIC CLASSIFICATION
# ============================================================

def classify(title, summary, default_topic):
    text = f"{title} {summary}".lower()

    groups = {
        "science": [
            "science", "research", "scientist", "space",
            "planet", "earth", "animal", "species",
            "discovery", "experiment", "climate",
            "fossil", "ocean", "nature",
        ],
        "technology": [
            "technology", "tech", "computer", "software",
            "internet", "robot", "artificial intelligence",
            " ai ", "phone", "video game", "cyber",
        ],
        "culture": [
            "music", "movie", "film", "art", "book",
            "museum", "history", "culture", "creator",
            "entertainment",
        ],
        "world": [
            "world", "international", "government",
            "election", "community", "country",
            "city", "education",
        ],
    }

    for topic, keywords in groups.items():
        if any(word in text for word in keywords):
            return topic

    return default_topic or "general"


# ============================================================
# EDITORIAL SCORING
# ============================================================

def score_story(title, summary, published_at, topic):
    text = f"{title} {summary}".lower()
    score = 0

    important_words = [
        "major", "new", "first", "breakthrough",
        "announces", "global", "launch",
        "discovery", "historic", "record",
    ]

    unusual_words = [
        "strange", "unusual", "mystery",
        "unexpected", "rare", "bizarre",
        "surprising", "hidden", "ancient",
    ]

    score += sum(
        3 for word in important_words if word in text
    )

    score += sum(
        4 for word in unusual_words if word in text
    )

    if topic == "discovery":
        score += 5
    elif topic == "science":
        score += 2

    if published_at:
        try:
            published = datetime.fromisoformat(
                published_at.replace("Z", "+00:00")
            )

            if published.tzinfo is None:
                published = published.replace(
                    tzinfo=timezone.utc
                )

            age_hours = (
                now_utc() - published.astimezone(timezone.utc)
            ).total_seconds() / 3600

            if 0 <= age_hours < 24:
                score += 5
            elif 24 <= age_hours < 72:
                score += 3
            elif 72 <= age_hours < 168:
                score += 1

        except (TypeError, ValueError):
            pass

    return score


def select_varied_stories(stories):
    stories.sort(
        key=lambda item: (
            item.get("editorial_score", 0),
            item.get("published_at", ""),
        ),
        reverse=True,
    )

    selected = []
    topic_counts = {}

    for story in stories:
        topic = story.get("topic", "general")

        if topic_counts.get(topic, 0) >= 30:
            continue

        selected.append(story)
        topic_counts[topic] = topic_counts.get(topic, 0) + 1

        if len(selected) >= MAX_STORIES:
            break

    return selected


# ============================================================
# FEED FETCHING
# ============================================================

def fetch_feed(feed_url, publisher):
    started = time.monotonic()

    request = urllib.request.Request(
        feed_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": (
                "application/rss+xml, application/atom+xml, "
                "application/xml, text/xml, */*"
            ),
        },
    )

    try:
        with urllib.request.urlopen(
            request,
            timeout=FEED_TIMEOUT,
        ) as response:
            http_status = response.status
            content = response.read(MAX_FEED_BYTES)

        stories = parse_feed(content, publisher)

        if not stories:
            raise ValueError(
                "Feed responded but contained no readable articles."
            )

        return {
            "success": True,
            "stories": stories,
            "http_status": http_status,
            "duration": round(time.monotonic() - started, 2),
            "error": "",
        }

    except urllib.error.HTTPError as error:
        return {
            "success": False,
            "stories": [],
            "http_status": error.code,
            "duration": round(time.monotonic() - started, 2),
            "error": f"HTTP {error.code}: {error.reason}",
        }

    except Exception as error:
        return {
            "success": False,
            "stories": [],
            "http_status": None,
            "duration": round(time.monotonic() - started, 2),
            "error": f"{type(error).__name__}: {error}"[:300],
        }


def get_feed_url(feed):
    if isinstance(feed, str):
        return feed

    if isinstance(feed, dict):
        return feed.get("url", "")

    return ""


# ============================================================
# DAILY RUN COUNTER
# ============================================================

def begin_run(state):
    today = now_local().date().isoformat()

    if state.get("last_run_date") != today:
        state["last_run_date"] = today
        state["daily_run_number"] = 0

    state["daily_run_number"] = (
        state.get("daily_run_number", 0) + 1
    )

    state["total_runs"] = state.get("total_runs", 0) + 1

    return state["daily_run_number"]


# ============================================================
# SIX-DAY ARCHIVE ROTATION
# ============================================================

def rotate_one_day():
    names = folder_names()

    oldest = HISTORY / names[-1]

    if oldest.exists():
        shutil.rmtree(oldest)

    # Move older folders first so nothing gets overwritten.
    for index in range(len(names) - 2, -1, -1):
        source = HISTORY / names[index]
        destination = HISTORY / names[index + 1]

        if destination.exists():
            shutil.rmtree(destination)

        if source.exists():
            source.rename(destination)

    (HISTORY / "today").mkdir(parents=True, exist_ok=True)


def rotate_archive(state):
    HISTORY.mkdir(parents=True, exist_ok=True)

    today = now_local().date()
    last_date_text = state.get("archive_date")

    if not last_date_text:
        # First run: create the folders without pretending
        # that historical reports exist.
        for name in folder_names():
            (HISTORY / name).mkdir(
                parents=True,
                exist_ok=True,
            )

        state["archive_date"] = today.isoformat()
        return 0

    try:
        last_date = datetime.fromisoformat(
            last_date_text
        ).date()
    except ValueError:
        last_date = today

    days_passed = max(0, (today - last_date).days)

    # Do not rotate again when another run happens today.
    # If several days were missed, perform the required
    # number of rotations.
    if days_passed >= len(folder_names()):
        for name in folder_names():
            folder = HISTORY / name

            if folder.exists():
                shutil.rmtree(folder)

        for name in folder_names():
            (HISTORY / name).mkdir(
                parents=True,
                exist_ok=True,
            )

    else:
        for _ in range(days_passed):
            rotate_one_day()

    state["archive_date"] = today.isoformat()

    return days_passed


# ============================================================
# REPORT FILES
# ============================================================

def report_path(report_type):
    folder = HISTORY / "today"
    folder.mkdir(parents=True, exist_ok=True)

    return folder / f"today-{report_type}.txt"


def append_source_report(
    run_number,
    feed_results,
    publisher_count,
    elapsed,
):
    successful = sum(
        1 for item in feed_results if item["success"]
    )

    failed = len(feed_results) - successful

    lines = [
        "",
        "=" * 72,
        "RABBIT HOLE — SOURCE REPORT",
        f"Date: {date_label()}",
        f"Run: {run_number}",
        f"Timestamp: {timestamp()}",
        "=" * 72,
        f"Configured publishers: {publisher_count}",
        f"Feeds attempted: {len(feed_results)}",
        f"Successful feeds: {successful}",
        f"Failed feeds: {failed}",
        f"Run duration: {elapsed:.2f} seconds",
        "",
    ]

    for result in feed_results:
        publisher = result["publisher"]
        feed_url = result["feed_url"]

        lines.append(
            f"[{'SUCCESS' if result['success'] else 'FAILED'}] "
            f"{publisher.get('name', 'Unknown publisher')}"
        )
        lines.append(f"  Feed: {feed_url}")
        lines.append(
            f"  HTTP status: "
            f"{result.get('http_status') or 'Unavailable'}"
        )
        lines.append(
            f"  Response time: {result['duration']} seconds"
        )
        lines.append(
            f"  Articles found: {len(result['stories'])}"
        )

        if result.get("error"):
            lines.append(f"  Error: {result['error']}")

        lines.append("")

    lines.extend([
        "-" * 72,
        f"Successful: {successful}",
        f"Failed: {failed}",
        "=" * 72,
        "",
    ])

    append_text(
        report_path("source-report"),
        "\n".join(lines),
    )


def append_daily_additions(
    run_number,
    new_articles,
    new_facts,
):
    if not new_articles and not new_facts:
        return

    lines = [
        "",
        "=" * 72,
        "RABBIT HOLE — DAILY ADDITIONS",
        f"Date: {date_label()}",
        f"Run: {run_number}",
        f"Timestamp: {timestamp()}",
        "=" * 72,
        "",
    ]

    if new_articles:
        lines.extend([
            "NEW NEWS ARTICLES",
            "-" * 72,
            "",
        ])

        for index, story in enumerate(new_articles, 1):
            lines.append(f"ARTICLE {index}")
            lines.append(
                json.dumps(
                    story,
                    ensure_ascii=False,
                    indent=2,
                )
            )
            lines.append("")

    if new_facts:
        lines.extend([
            "NEW FACTS",
            "-" * 72,
            "",
        ])

        for index, fact in enumerate(new_facts, 1):
            lines.append(f"FACT {index}")
            lines.append(
                json.dumps(
                    fact,
                    ensure_ascii=False,
                    indent=2,
                )
            )
            lines.append("")

    lines.extend([
        "-" * 72,
        f"Articles added this run: {len(new_articles)}",
        f"Facts added this run: {len(new_facts)}",
        "=" * 72,
        "",
    ])

    append_text(
        report_path("daily-additions"),
        "\n".join(lines),
    )


# ============================================================
# FACT TRACKING
# ============================================================

def get_fact_id(fact):
    if fact.get("id"):
        return str(fact["id"])

    return make_id(
        fact.get("fact", json.dumps(fact, sort_keys=True))
    )


def find_new_facts(facts_data, state):
    facts = facts_data.get("facts", [])

    known_ids = set(state.get("known_fact_ids", []))

    # On the very first run, existing facts are the baseline.
    # This prevents every existing fact being reported as new.
    if not state.get("fact_tracking_initialized"):
        state["known_fact_ids"] = [
            get_fact_id(fact) for fact in facts
        ]
        state["fact_tracking_initialized"] = True

        return []

    new_facts = []

    for fact in facts:
        fact_id = get_fact_id(fact)

        if fact_id not in known_ids:
            new_facts.append(fact)
            known_ids.add(fact_id)

    state["known_fact_ids"] = sorted(known_ids)

    return new_facts


# ============================================================
# ARTICLE HISTORY AND DEDUPLICATION
# ============================================================

def merge_articles(old_stories, incoming_stories):
    old_by_url = {}

    for story in old_stories:
        url = story.get("source_url")

        if url:
            old_by_url[url] = story

    merged = dict(old_by_url)
    new_articles = []

    for story in incoming_stories:
        url = story.get("source_url")

        if not url:
            continue

        if url in merged:
            # Preserve the original added date.
            story["added_at"] = merged[url].get(
                "added_at",
                timestamp(),
            )

            # Preserve an existing editorial teaser if present.
            if merged[url].get("teaser"):
                story["teaser"] = merged[url]["teaser"]

        else:
            story["added_at"] = timestamp()
            new_articles.append(story)

        merged[url] = story

    all_stories = list(merged.values())

    for story in all_stories:
        story["topic"] = classify(
            story.get("title", ""),
            story.get("summary", ""),
            story.get("topic", "general"),
        )

        story["category"] = story["topic"]

        story["editorial_score"] = score_story(
            story.get("title", ""),
            story.get("summary", ""),
            story.get("published_at", ""),
            story["topic"],
        )

    selected = select_varied_stories(all_stories)

    return selected, new_articles


# ============================================================
# MASTER ERROR LOG
# ============================================================

def error_identity(publisher, feed_url):
    return make_id(
        f"{publisher.get('id', publisher.get('name', 'unknown'))}"
        f"|{feed_url}"
    )


def update_error_records(
    error_state,
    feed_results,
    run_number,
    total_runs,
):
    errors = error_state.setdefault("errors", {})
    current_time = now_local()

    failed_keys = set()

    for result in feed_results:
        if result["success"]:
            continue

        publisher = result["publisher"]
        feed_url = result["feed_url"]
        key = error_identity(publisher, feed_url)

        failed_keys.add(key)

        error = errors.setdefault(key, {
            "id": key,
            "description": (
                f"Couldn't reach "
                f"{publisher.get('name', 'Unknown publisher')}"
            ),
            "publisher": publisher.get(
                "name",
                "Unknown publisher",
            ),
            "feed_url": feed_url,
            "status": "RECENT",
            "previous_status": "NONE",
            "lifetime_occurrences": 0,
            "cycle_occurrences": 0,
            "first_occurrence": "",
            "last_occurrence": "",
            "resolution_date": "",
            "resolution": "",
            "last_seen_run": 0,
            "last_seen_at": "",
            "occurrences": [],
        })

        # A returning error begins a new active cycle.
        if error["status"] == "RESOLVED":
            error["previous_status"] = "RESOLVED"
            error["status"] = "RECENT"
            error["cycle_occurrences"] = 0

        error["lifetime_occurrences"] += 1
        error["cycle_occurrences"] += 1

        error["last_seen_run"] = total_runs
        error["last_seen_at"] = current_time.isoformat()

        if not error["first_occurrence"]:
            error["first_occurrence"] = (
                current_time.isoformat()
            )

        error["last_occurrence"] = (
            current_time.isoformat()
        )

        if error["cycle_occurrences"] >= 3:
            error["status"] = "CHRONIC"
        else:
            error["status"] = "RECENT"

        error["occurrences"].append({
            "date": current_time.strftime("%m/%d/%Y"),
            "run": run_number,
            "total_run": total_runs,
            "timestamp": current_time.isoformat(
                timespec="seconds"
            ),
            "detail": result.get("error", "Unknown error"),
        })

    # Expire detailed occurrences after 15 days.
    retention_start = current_time - timedelta(
        days=ERROR_RETENTION_DAYS
    )

    for error in errors.values():
        retained = []

        for occurrence in error.get("occurrences", []):
            try:
                occurrence_time = datetime.fromisoformat(
                    occurrence["timestamp"]
                )

                if occurrence_time.tzinfo is None:
                    occurrence_time = occurrence_time.replace(
                        tzinfo=TIMEZONE
                    )

                if occurrence_time >= retention_start:
                    retained.append(occurrence)

            except (KeyError, ValueError):
                continue

        error["occurrences"] = retained

    # Resolve errors after 3 days OR 10 completed runs
    # without another occurrence, whichever comes first.
    for key, error in errors.items():
        if error["status"] == "RESOLVED":
            continue

        if key in failed_keys:
            continue

        try:
            last_seen = datetime.fromisoformat(
                error["last_seen_at"]
            )

            if last_seen.tzinfo is None:
                last_seen = last_seen.replace(
                    tzinfo=TIMEZONE
                )

        except (ValueError, TypeError):
            continue

        days_without_error = (
            current_time - last_seen
        ).total_seconds() / 86400

        runs_without_error = (
            total_runs - error["last_seen_run"]
        )

        if (
            days_without_error >= 3
            or runs_without_error >= 10
        ):
            error["previous_status"] = error["status"]
            error["status"] = "RESOLVED"

            error["resolution_date"] = (
                current_time.isoformat()
            )

            if days_without_error >= 3:
                error["resolution"] = (
                    "Automatically resolved: "
                    "3 days without recurrence."
                )
            else:
                error["resolution"] = (
                    "Automatically resolved: "
                    "10 collection runs without recurrence."
                )


def render_error_log(error_state):
    errors = list(
        error_state.get("errors", {}).values()
    )

    chronic = [
        error for error in errors
        if error["status"] == "CHRONIC"
    ]

    recent = [
        error for error in errors
        if error["status"] == "RECENT"
    ]

    resolved = [
        error for error in errors
        if error["status"] == "RESOLVED"
    ]

    chronic.sort(
        key=lambda item: (
            item["cycle_occurrences"],
            item["last_seen_at"],
        ),
        reverse=True,
    )

    recent.sort(
        key=lambda item: item["last_seen_at"],
        reverse=True,
    )

    resolved.sort(
        key=lambda item: item.get("resolution_date", ""),
        reverse=True,
    )

    lines = [
        "RABBIT HOLE — MASTER ERROR LOG",
        "=" * 72,
        f"Last updated: {timestamp()}",
        f"Occurrence retention: {ERROR_RETENTION_DAYS} days",
        f"Total tracked error identities: {len(errors)}",
        f"Chronic errors: {len(chronic)}",
        f"Recent errors: {len(recent)}",
        f"Resolved errors: {len(resolved)}",
        "",
    ]

    sections = [
        ("CHRONIC ERRORS", chronic),
        ("RECENT ERRORS", recent),
        ("RESOLVED ERRORS", resolved),
    ]

    for section_name, section_errors in sections:
        lines.extend([
            "=" * 72,
            section_name,
            "=" * 72,
            "",
        ])

        if not section_errors:
            lines.extend(["No errors in this section.", ""])
            continue

        for error in section_errors:
            lines.append(
                f"({error['lifetime_occurrences']}) "
                f"{error['description']}"
            )

            lines.append(
                f"    Status: {error['status']}"
            )

            lines.append(
                f"    Previous Status: "
                f"{error.get('previous_status', 'NONE')}"
            )

            lines.append(
                f"    Lifetime occurrences: "
                f"{error['lifetime_occurrences']}"
            )

            lines.append(
                f"    Current cycle occurrences: "
                f"{error['cycle_occurrences']}"
            )

            lines.append(
                f"    First occurrence: "
                f"{error['first_occurrence']}"
            )

            lines.append(
                f"    Last occurrence: "
                f"{error['last_occurrence']}"
            )

            if error["status"] == "RESOLVED":
                lines.append(
                    f"    Resolution date: "
                    f"{error['resolution_date']}"
                )

                lines.append(
                    f"    Resolution: {error['resolution']}"
                )

            lines.append("    Occurrence history:")

            if error["occurrences"]:
                for occurrence in error["occurrences"]:
                    lines.append(
                        f"      - {occurrence['date']} "
                        f"Run {occurrence['run']} "
                        f"[{occurrence['timestamp']}]"
                    )

                    lines.append(
                        f"        Detail: {occurrence['detail']}"
                    )
            else:
                lines.append(
                    "      - EXPIRED "
                    "(individual entries older than 15 days)"
                )

            lines.append("")

    lines.extend([
        "=" * 72,
        "END OF MASTER ERROR LOG",
        "=" * 72,
        "",
    ])

    return "\n".join(lines)


def save_error_log(error_state):
    HISTORY.mkdir(parents=True, exist_ok=True)

    ERROR_LOG.write_text(
        render_error_log(error_state),
        encoding="utf-8",
    )


# ============================================================
# MAIN COLLECTION PIPELINE
# ============================================================

def main():
    started = time.monotonic()

    print("=" * 60)
    print("RABBIT HOLE MASTER COLLECTOR")
    print("=" * 60)

    # Load persistent state.
    state = load_json(STATE_FILE, {})
    error_state = load_json(
        ERROR_STATE_FILE,
        {"errors": {}},
    )

    run_number = begin_run(state)

    # Rotate archive before writing today's reports.
    rotations = rotate_archive(state)

    print(f"Pacific date: {date_label()}")
    print(f"Daily run: {run_number}")
    print(f"Archive rotations: {rotations}")

    # Load the publisher registry and existing collections.
    sources_data = load_json(SOURCES_FILE, {})
    old_news = load_json(
        NEWS_FILE,
        {"stories": []},
    )
    facts_data = load_json(
        FACTS_FILE,
        {"facts": []},
    )

    publishers = sources_data.get("publishers", [])

    if not isinstance(publishers, list):
        raise ValueError(
            "sources.json must contain a publishers array."
        )

    old_stories = old_news.get("stories", [])
    all_facts = facts_data.get("facts", [])

    # Prepare all enabled feed jobs.
    feed_jobs = []

    for publisher in publishers:
        if not publisher.get("enabled", True):
            continue

        for feed in publisher.get("feeds", []):
            feed_url = get_feed_url(feed)

            if feed_url.startswith(("http://", "https://")):
                feed_jobs.append((feed_url, publisher))

    print(f"Configured publishers: {len(publishers)}")
    print(f"Feeds to check: {len(feed_jobs)}")

    # Fetch all feeds concurrently.
    feed_results = []

    with ThreadPoolExecutor(
        max_workers=MAX_WORKERS
    ) as executor:

        futures = {
            executor.submit(
                fetch_feed,
                feed_url,
                publisher,
            ): (feed_url, publisher)
            for feed_url, publisher in feed_jobs
        }

        for future in as_completed(futures):
            feed_url, publisher = futures[future]

            try:
                result = future.result()
            except Exception as error:
                result = {
                    "success": False,
                    "stories": [],
                    "http_status": None,
                    "duration": 0,
                    "error": (
                        f"{type(error).__name__}: {error}"
                    )[:300],
                }

            feed_results.append({
                "feed_url": feed_url,
                "publisher": publisher,
                **result,
            })

    feed_results.sort(
        key=lambda item: (
            item["publisher"].get("name", ""),
            item["feed_url"],
        )
    )

    # Combine articles from every successful feed.
    incoming_by_url = {}

    for result in feed_results:
        for story in result["stories"]:
            incoming_by_url[story["source_url"]] = story

    incoming_stories = list(incoming_by_url.values())

    # Preserve article history and score/select articles.
    selected_stories, new_articles = merge_articles(
        old_stories,
        incoming_stories,
    )

    # Save the permanent news collection.
    news_output = {
        "generated_at": now_utc().isoformat(),
        "story_count": len(selected_stories),
        "stories": selected_stories,
    }

    save_json(NEWS_FILE, news_output)

    # Detect newly added facts without changing facts.json.
    new_facts = find_new_facts(
        facts_data,
        state,
    )

    # Update publisher health information.
    publisher_status = {}

    for publisher in publishers:
        publisher_id = publisher.get("id", "unknown")

        matching = [
            result for result in feed_results
            if result["publisher"].get("id") == publisher_id
        ]

        successful = sum(
            1 for result in matching if result["success"]
        )

        failed = len(matching) - successful

        publisher_status[publisher_id] = {
            "id": publisher_id,
            "name": publisher.get("name", "Unknown"),
            "enabled": publisher.get("enabled", True),
            "working": successful > 0,
            "successful_feeds": successful,
            "failed_feeds": failed,
            "article_count": sum(
                len(result["stories"])
                for result in matching
            ),
        }

    enabled_publishers = [
        item for item in publisher_status.values()
        if item["enabled"]
    ]

    working_publishers = sum(
        1 for item in enabled_publishers if item["working"]
    )

    failed_publishers = sum(
        1 for item in enabled_publishers if not item["working"]
    )

    successful_feeds = sum(
        1 for result in feed_results if result["success"]
    )

    failed_feeds = len(feed_results) - successful_feeds

    status_output = {
        "generated_at": now_utc().isoformat(),
        "configured_publishers": len(publishers),
        "enabled_publishers": len(enabled_publishers),
        "working_publishers": working_publishers,
        "working_publisher_count": working_publishers,
        "failed_publishers": failed_publishers,
        "feeds_attempted": len(feed_results),
        "successful_feeds": successful_feeds,
        "failed_feeds": failed_feeds,
        "publishers": list(publisher_status.values()),
    }

    save_json(STATUS_FILE, status_output)

    # Update the permanent error records.
    update_error_records(
        error_state,
        feed_results,
        run_number,
        state["total_runs"],
    )

    # Generate this run's reports.
    elapsed = time.monotonic() - started

    append_source_report(
        run_number,
        feed_results,
        len(publishers),
        elapsed,
    )

    append_daily_additions(
        run_number,
        new_articles,
        new_facts,
    )

    save_error_log(error_state)

    # Save state only after the run has completed.
    save_json(STATE_FILE, state)
    save_json(ERROR_STATE_FILE, error_state)

    print("")
    print("=" * 60)
    print("COLLECTION COMPLETE")
    print("=" * 60)
    print(f"Feeds attempted: {len(feed_results)}")
    print(f"Successful feeds: {successful_feeds}")
    print(f"Failed feeds: {failed_feeds}")
    print(f"Working publishers: {working_publishers}")
    print(f"Failed publishers: {failed_publishers}")
    print(f"Articles received: {len(incoming_stories)}")
    print(f"New articles: {len(new_articles)}")
    print(f"Articles retained: {len(selected_stories)}")
    print(f"New facts: {len(new_facts)}")
    print(f"Duration: {elapsed:.2f} seconds")
    print("")
    print("Reports saved in data/history/today/")
    print("Master error log updated.")
    print("")


if __name__ == "__main__":
    main()
