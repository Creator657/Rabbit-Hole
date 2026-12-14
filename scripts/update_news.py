import hashlib
import html
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlparse


FEEDS = [
    {
        "name": "BBC News",
        "url": "https://feeds.bbci.co.uk/news/rss.xml",
        "topic": "world",
    },
    {
        "name": "NPR",
        "url": "https://feeds.npr.org/1001/rss.xml",
        "topic": "world",
    },
    {
        "name": "NASA",
        "url": "https://www.nasa.gov/news-release/feed/",
        "topic": "science",
    },
    {
        "name": "ScienceDaily",
        "url": "https://www.sciencedaily.com/rss/all.xml",
        "topic": "science",
    },
    {
        "name": "ScienceDaily: Strange & Offbeat",
        "url": "https://www.sciencedaily.com/rss/strange_offbeat.xml",
        "topic": "discovery",
    },
    {
        "name": "The Verge",
        "url": "https://www.theverge.com/rss/index.xml",
        "topic": "technology",
    },
    {
        "name": "The Guardian: World",
        "url": "https://www.theguardian.com/world/rss",
        "topic": "world",
    },
]

HEADERS = {
    "User-Agent": "RabbitHoleNewsCollector/1.0"
}

OUTPUT = Path("data/news.json")
MAX_STORIES = 60


def clean_text(value):
    """Remove HTML markup and normalize feed text."""
    if not value:
        return ""

    value = html.unescape(value)
    value = re.sub(r"<script.*?</script>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<style.*?</style>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<[^>]+>", " ", value)
    value = re.sub(r"\s+", " ", value)

    return value.strip()


def get_child_text(element, names):
    """Find an RSS or Atom field, including namespaced fields."""
    for child in element:
        tag = child.tag.split("}")[-1].lower()

        if tag in names:
            return child.text or ""

    return ""


def get_link(element):
    """Read either an RSS link or an Atom link."""
    for child in element:
        tag = child.tag.split("}")[-1].lower()

        if tag == "link":
            href = child.attrib.get("href")
            if href:
                relation = child.attrib.get("rel", "alternate")
                if relation == "alternate":
                    return href
            if child.text:
                return child.text.strip()

    return ""


def get_image(element):
    """Read a feed image when one is supplied."""
    for child in element.iter():
        tag = child.tag.split("}")[-1].lower()

        if tag in ("thumbnail", "content", "enclosure"):
            image_url = child.attrib.get("url")
            media_type = child.attrib.get("type", "")

            if image_url and (
                tag != "enclosure" or media_type.startswith("image/")
            ):
                return image_url

    return ""


def parse_date(value):
    if not value:
        return ""

    try:
        date = parsedate_to_datetime(value)
        if date.tzinfo is None:
            date = date.replace(tzinfo=timezone.utc)
        return date.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        pass

    try:
        date = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if date.tzinfo is None:
            date = date.replace(tzinfo=timezone.utc)
        return date.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        return ""


def classify(title, summary, default_topic):
    text = f"{title} {summary}".lower()

    groups = {
        "science": [
            "science", "research", "scientist", "space", "planet",
            "earth", "animal", "species", "discovery", "experiment",
            "climate", "fossil", "ocean", "nature",
        ],
        "technology": [
            "technology", "tech", "computer", "software", "internet",
            "robot", "artificial intelligence", "ai", "phone",
            "video game", "cyber",
        ],
        "culture": [
            "music", "movie", "film", "art", "book", "museum",
            "history", "culture", "creator", "entertainment",
        ],
        "world": [
            "world", "international", "government", "election",
            "community", "country", "city", "education",
        ],
    }

    for topic, keywords in groups.items():
        if any(word in text for word in keywords):
            return topic

    return default_topic


def score_story(title, summary, published_at, topic):
    """A simple first-pass editorial score, not an AI judgment."""
    text = f"{title} {summary}".lower()
    score = 0

    important_words = [
        "major", "new", "first", "breakthrough", "announces",
        "global", "launch", "discovery", "historic", "record",
    ]
    unusual_words = [
        "strange", "unusual", "mystery", "unexpected", "rare",
        "bizarre", "surprising", "hidden", "ancient",
    ]

    score += sum(3 for word in important_words if word in text)
    score += sum(4 for word in unusual_words if word in text)

    if topic == "discovery":
        score += 5
    elif topic == "science":
        score += 2

    if published_at:
        try:
            date = datetime.fromisoformat(published_at)
            age_hours = (
                datetime.now(timezone.utc) - date
            ).total_seconds() / 3600

            if age_hours < 24:
                score += 5
            elif age_hours < 72:
                score += 3
            elif age_hours < 168:
                score += 1
        except ValueError:
            pass

    return score


def read_feed(feed):
    request = urllib.request.Request(
        feed["url"],
        headers=HEADERS,
    )

    with urllib.request.urlopen(request, timeout=25) as response:
        content = response.read()

    root = ET.fromstring(content)
    items = []

    for element in root.iter():
        tag = element.tag.split("}")[-1].lower()

        if tag not in ("item", "entry"):
            continue

        title = clean_text(
            get_child_text(element, ["title"])
        )
        summary = clean_text(
            get_child_text(
                element,
                ["description", "summary", "content", "encoded"],
            )
        )
        link = get_link(element)

        if not title or not link:
            continue

        published = get_child_text(
            element,
            ["pubdate", "published", "updated", "date"],
        )

        published_at = parse_date(published)
        topic = classify(title, summary, feed["topic"])

        story_id = hashlib.sha256(
            link.encode("utf-8")
        ).hexdigest()[:16]

        items.append({
            "id": story_id,
            "title": title,
            "summary": summary[:700],
            "source_name": feed["name"],
            "source_url": link,
            "published_at": published_at,
            "image_url": get_image(element),
            "topic": topic,
            "editorial_score": score_story(
                title, summary, published_at, topic
            ),
        })

    return items


def select_varied_stories(stories):
    """Avoid allowing one topic to take over the whole front page."""
    stories.sort(
        key=lambda item: (
            item["editorial_score"],
            item["published_at"],
        ),
        reverse=True,
    )

    selected = []
    topic_counts = {}

    for story in stories:
        topic = story["topic"]

        if topic_counts.get(topic, 0) >= 12:
            continue

        selected.append(story)
        topic_counts[topic] = topic_counts.get(topic, 0) + 1

        if len(selected) >= MAX_STORIES:
            break

    return selected


def main():
    stories_by_url = {}

    for feed in FEEDS:
        try:
            feed_stories = read_feed(feed)

            for story in feed_stories:
                stories_by_url[story["source_url"]] = story

            print(f"Collected {len(feed_stories)} stories from {feed['name']}")

        except Exception as error:
            print(f"Feed failed: {feed['name']}: {error}")

        time.sleep(1)

    stories = select_varied_stories(
        list(stories_by_url.values())
    )

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)

    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "story_count": len(stories),
        "stories": stories,
    }

    OUTPUT.write_text(
        json.dumps(data, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    print(f"Saved {len(stories)} stories to {OUTPUT}")


if __name__ == "__main__":
    main()
