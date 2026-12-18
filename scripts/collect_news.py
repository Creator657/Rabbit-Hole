import json
import hashlib
import html
import re
import time
import urllib.request
import urllib.error
import xml.etree.ElementTree as ET

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SOURCES_FILE = ROOT / "data" / "sources.json"
NEWS_FILE = ROOT / "data" / "news.json"
STATUS_FILE = ROOT / "data" / "source_status.json"

MAX_STORIES = 240
MAX_WORKERS = 12
FEED_TIMEOUT = 15

USER_AGENT = (
    "RabbitHoleNewsCollector/1.0 "
    "(RSS reader; contact: repository owner)"
)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def clean_text(value):
    if not value:
        return ""

    value = html.unescape(str(value))
    value = re.sub(r"<script.*?</script>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<style.*?</style>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<[^>]+>", " ", value)
    value = re.sub(r"\s+", " ", value)

    return value.strip()


def parse_date(value):
    if not value:
        return ""

    value = value.strip()

    try:
        parsed = parsedate_to_datetime(value)

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        pass

    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        return ""


def local_name(tag):
    return tag.rsplit("}", 1)[-1].lower()


def child_text(element, names):
    wanted = {name.lower() for name in names}

    for child in element.iter():
        if child is element:
            continue

        if local_name(child.tag) in wanted and child.text:
            text = child.text.strip()

            if text:
                return text

    return ""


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
    image = ""

    for item in element.iter():
        tag = local_name(item.tag)

        if tag in ("thumbnail", "content"):
            image = (
                item.attrib.get("url")
                or item.attrib.get("href")
                or ""
            )

        elif tag == "enclosure":
            media_type = item.attrib.get("type", "")

            if media_type.startswith("image/"):
                image = item.attrib.get("url", "")

        if image:
            break

    if not image and description:
        finder = ImageFinder()

        try:
            finder.feed(description)
            image = finder.image_url
        except Exception:
            pass

    if image.startswith("//"):
        image = "https:" + image

    if not image.startswith(("http://", "https://")):
        return ""

    return image


def get_article_link(element):
    for item in element.iter():
        if local_name(item.tag) == "link":
            href = item.attrib.get("href", "").strip()

            if href:
                return href

            if item.text and item.text.strip():
                return item.text.strip()

    return ""


def parse_feed(xml_content, publisher):
    root = ET.fromstring(xml_content)
    entries = []

    for element in root.iter():
        if local_name(element.tag) not in ("item", "entry"):
            continue

        title = child_text(element, ["title"])
        link = get_article_link(element)

        description = child_text(
            element,
            ["encoded", "description", "summary", "content"]
        )

        published = child_text(
            element,
            ["published", "pubdate", "updated", "date", "issued"]
        )

        if not title or not link:
            continue

        summary = clean_text(description)

        if len(summary) > 900:
            summary = summary[:897].rsplit(" ", 1)[0] + "..."

        image_url = find_image(element, description)

        entries.append({
            "title": clean_text(title),
            "summary": summary,
            "source_name": publisher.get("name", "Unknown source"),
            "source_id": publisher.get("id", ""),
            "source_url": link,
            "publisher_url": publisher.get("website", ""),
            "published_at": parse_date(published),
            "image_url": image_url,
            "topic": publisher.get("category", "General"),
            "category": publisher.get("category", "General"),
        })

    return entries


def fetch_feed(feed_url, publisher):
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
            timeout=FEED_TIMEOUT
        ) as response:
            content = response.read(4_000_000)

        entries = parse_feed(content, publisher)

        return {
            "success": True,
            "entries": entries,
            "error": "",
        }

    except Exception as error:
        return {
            "success": False,
            "entries": [],
            "error": str(error)[:250],
        }


def make_story_id(url, title):
    value = url or title
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:16]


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
def main():
    print("Starting Rabbit Hole news collection...")

    sources_data = load_json(SOURCES_FILE, {})
    old_news = load_json(NEWS_FILE, {"stories": []})

    publishers = sources_data.get("publishers", [])

    if not isinstance(publishers, list):
        raise ValueError(
            "data/sources.json must contain a 'publishers' array."
        )

    # Keep the original first-added date for stories we've seen before.
    previous_added_dates = {}

    for story in old_news.get("stories", []):
        url = story.get("source_url", "")

        if url and story.get("added_at"):
            previous_added_dates[url] = story["added_at"]

    # Prepare enabled publisher feeds.
    feed_jobs = []
    publisher_results = {}

    for publisher in publishers:
        publisher_id = publisher.get("id", "unknown")

        publisher_results[publisher_id] = {
            "id": publisher_id,
            "name": publisher.get("name", "Unknown source"),
            "enabled": publisher.get("enabled", True),
            "working": False,
            "successful_feeds": 0,
            "failed_feeds": 0,
            "article_count": 0,
            "errors": [],
        }

        if not publisher.get("enabled", True):
            continue

        feeds = publisher.get("feeds", [])

        for feed in feeds:
            if isinstance(feed, str):
                feed_url = feed
            else:
                feed_url = feed.get("url", "")

            if not feed_url.startswith(("http://", "https://")):
                continue

            feed_jobs.append((feed_url, publisher))

    print(
        f"Checking {len(feed_jobs)} feeds "
        f"from {len(publishers)} configured publishers..."
    )

    collected_stories = {}

    # Fetch feeds concurrently to avoid waiting on each publisher in turn.
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {
            executor.submit(fetch_feed, url, publisher): (url, publisher)
            for url, publisher in feed_jobs
        }

        for future in as_completed(futures):
            feed_url, publisher = futures[future]
            publisher_id = publisher.get("id", "unknown")

            result = future.result()
            publisher_status = publisher_results[publisher_id]

            if result["success"]:
                publisher_status["successful_feeds"] += 1

                for story in result["entries"]:
                    url = story["source_url"]

                    if not url:
                        continue

                    story["id"] = make_story_id(
                        url,
                        story["title"]
                    )

                    story["added_at"] = (
                        previous_added_dates.get(url)
                        or now_iso()
                    )

                    # Keep the first copy found for a URL.
                    if url not in collected_stories:
                        collected_stories[url] = story

                publisher_status["article_count"] += len(
                    result["entries"]
                )

            else:
                publisher_status["failed_feeds"] += 1

                if len(publisher_status["errors"]) < 3:
                    publisher_status["errors"].append({
                        "feed": feed_url,
                        "error": result["error"],
                    })

    # Determine which publishers returned valid feed responses.
    for publisher_status in publisher_results.values():
        publisher_status["working"] = (
            publisher_status["successful_feeds"] > 0
        )

    # Sort newest first. Stories without publication dates go later.
    stories = list(collected_stories.values())

    stories.sort(
        key=lambda story: (
            story.get("published_at", "") or "",
            story.get("added_at", ""),
        ),
        reverse=True,
    )

    stories = stories[:MAX_STORIES]

    # Save the collected articles.
    news_output = {
        "generated_at": now_iso(),
        "story_count": len(stories),
        "stories": stories,
    }

    save_json(NEWS_FILE, news_output)

    # Save publisher health information separately.
    working_count = sum(
        1
        for item in publisher_results.values()
        if item["working"]
    )

    enabled_count = sum(
        1
        for item in publisher_results.values()
        if item["enabled"]
    )

    failed_count = sum(
        1
        for item in publisher_results.values()
        if item["enabled"] and not item["working"]
    )

    status_output = {
        "generated_at": now_iso(),
        "configured_publishers": len(publishers),
        "enabled_publishers": enabled_count,
        "working_publishers": working_count,
        "working_publisher_count": working_count,
        "failed_publishers": failed_count,
        "publishers": list(publisher_results.values()),
    }

    save_json(STATUS_FILE, status_output)

    print("")
    print("Rabbit Hole collection complete!")
    print(f"Configured publishers: {len(publishers)}")
    print(f"Enabled publishers: {enabled_count}")
    print(f"Working publishers: {working_count}")
    print(f"Publishers with no working feeds: {failed_count}")
    print(f"Articles collected: {len(stories)}")
    print("")
    print("Updated data/news.json")
    print("Updated data/source_status.json")


if __name__ == "__main__":
    main()
