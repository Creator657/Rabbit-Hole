
/* ==========================================
   RABBIT HOLE
   Discovery engine
   ========================================== */

const DATA_URL = "data/news.json";
const FACTS_URL = "data/facts.json";
const SOURCES_URL = "data/sources.json";
const STATUS_URL = "data/source_status.json";

const STORAGE_KEYS = {
  saved: "rabbit-hole-saved",
  personalization: "rabbit-hole-personalization",
  trails: "rabbit-hole-trails"
};

const INITIAL_PAGE_SIZE = 60;
const MAX_PAGE_SIZE = 75;
const LOAD_MORE_AMOUNT = 15;
const HOME_FEED_SIZE = 53;
const UNEXPECTED_SIZE = 6;

let stories = [];
let facts = [];
let publishers = [];
let sourceHealth = null;
let newsGeneratedAt = null;
let savedStories = loadStorage(STORAGE_KEYS.saved, []);
let trailHistory = loadStorage(STORAGE_KEYS.trails, []);
let currentView = "discover";
let pageLimit = INITIAL_PAGE_SIZE;
let toastTimer;

const elements = {
  greeting: document.getElementById("greeting"),
  description: document.getElementById("welcome-description"),
  dailyLabel: document.getElementById("daily-label"),

  featured: document.getElementById("featured-story"),
  feed: document.getElementById("story-feed"),
  factFeed: document.getElementById("fact-feed"),
  feedCount: document.getElementById("feed-count"),
  unexpectedFeed: document.getElementById("unexpected-feed"),
  trails: document.getElementById("rabbit-hole-trails"),

  articleCount: document.getElementById("article-count"),
  factCount: document.getElementById("fact-count"),
  sourceCount: document.getElementById("source-count"),
  lastUpdated: document.getElementById("last-updated"),

  savedFeed: document.getElementById("saved-feed"),
  savedCount: document.getElementById("saved-count"),
  emptySaved: document.getElementById("empty-saved"),

  discoverView: document.getElementById("discover-view"),
  savedView: document.getElementById("saved-view"),

  homeButton: document.getElementById("home-button"),
  discoverButton: document.getElementById("discover-button"),
  secondaryHomeButton: document.getElementById("home-button-secondary"),
  savedButton: document.getElementById("saved-button"),
  settingsButton: document.getElementById("settings-button"),

  rabbitDialog: document.getElementById("rabbit-dialog"),
  rabbitContent: document.getElementById("rabbit-content"),

  statsDialog: document.getElementById("stats-dialog"),
  statsContent: document.getElementById("stats-content"),

  settingsDialog: document.getElementById("settings-dialog"),
  savedSort: document.getElementById("saved-sort"),
  toast: document.getElementById("toast")
};

/* ==========================================
   STORAGE
   ========================================== */

function loadStorage(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function saveSaved() {
  localStorage.setItem(
    STORAGE_KEYS.saved,
    JSON.stringify(savedStories)
  );

  updateSavedCount();
}

function saveTrails() {
  localStorage.setItem(
    STORAGE_KEYS.trails,
    JSON.stringify(trailHistory)
  );
}

function getPersonalization() {
  return localStorage.getItem(
    STORAGE_KEYS.personalization
  ) || "full";
}

function setPersonalization(value) {
  if (!["full", "limited", "none"].includes(value)) return;

  localStorage.setItem(
    STORAGE_KEYS.personalization,
    value
  );

  updateWelcome();
  renderHome();

  showToast("Your preferences have been updated.");
}

/* ==========================================
   SAFETY AND FORMATTING
   ========================================== */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function safeURL(value) {
  try {
    const url = new URL(value, window.location.href);

    return ["https:", "http:"].includes(url.protocol)
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function formatDate(value) {
  if (!value) return "Date unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(date);
}

function formatUpdateDate(value) {
  if (!value) return "Update date unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Update date unavailable";
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

/* ==========================================
   PERSONALIZATION
   ========================================== */

function getTimePeriod() {
  const hour = new Date().getHours();

  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 22) return "evening";

  return "night";
}

function updateWelcome() {
  const period = getTimePeriod();
  const personalization = getPersonalization();

  const messages = {
    morning: [
      "Good morning, curious mind.",
      "A fresh day. A fresh rabbit hole."
    ],
    afternoon: [
      "Take a little detour.",
      "There's more to today than you think."
    ],
    evening: [
      "The evening is yours to explore.",
      "One more interesting thing before the day ends?"
    ],
    night: [
      "Still curious? Good.",
      "The world gets stranger after dark."
    ]
  };

  const options = messages[period];
  const day = new Date().getDate();

  elements.greeting.textContent =
    options[day % options.length];

  if (personalization === "none") {
    elements.dailyLabel.textContent = "THE DAILY DISCOVERY";
    elements.description.textContent =
      "News and facts from over 125+ sources. Follow your curiosity wherever it leads.";
  } else if (personalization === "limited") {
    elements.dailyLabel.textContent = "YOUR DAILY DETOUR";
    elements.description.textContent =
      "News and facts from over 125+ sources, with a little influence from what you've saved.";
  } else {
    elements.dailyLabel.textContent = "YOUR DAILY DETOUR";
    elements.description.textContent =
      "News and facts from over 125+ sources. A little something interesting, picked for your curiosity.";
  }
}

/* ==========================================
   DATA LOADING
   ========================================== */

async function fetchJSON(url, fallback) {
  try {
    const response = await fetch(url, { cache: "no-store" });

    if (!response.ok) {
      throw new Error(`Could not load ${url}: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    console.warn(error);
    return fallback;
  }
}

function normalizeNews(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.stories)) return data.stories;
  if (Array.isArray(data?.articles)) return data.articles;
  return [];
}

function normalizeFacts(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.facts)) return data.facts;
  return [];
}

function normalizeSources(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.sources)) return data.sources;
  return [];
}

async function loadData() {
  const [newsData, factsData, sourcesData, statusData] =
    await Promise.all([
      fetchJSON(DATA_URL, { stories: [] }),
      fetchJSON(FACTS_URL, { facts: [] }),
      fetchJSON(SOURCES_URL, { sources: [] }),
      fetchJSON(STATUS_URL, null)
    ]);

  stories = normalizeNews(newsData);
  facts = normalizeFacts(factsData);
  publishers = normalizeSources(sourcesData);
  sourceHealth = statusData;

  newsGeneratedAt =
    newsData?.generated_at ||
    newsData?.updated_at ||
    null;

  updateStats();
  renderHome();
}

/* ==========================================
   STATISTICS
   ========================================== */

function getWorkingSourceCount() {
  if (!sourceHealth) return null;

  return Number(
    sourceHealth.working_publishers ??
    sourceHealth.working_sources ??
    sourceHealth.working ??
    0
  );
}

function updateStats() {
  elements.articleCount.textContent =
    stories.length.toLocaleString();

  elements.factCount.textContent =
    facts.length.toLocaleString();

  elements.sourceCount.textContent =
    publishers.length.toLocaleString();

  elements.lastUpdated.textContent = newsGeneratedAt
    ? `Last update: ${formatUpdateDate(newsGeneratedAt)}`
    : "Update date unavailable";

  if (elements.feedCount) {
    elements.feedCount.textContent =
      `${stories.length.toLocaleString()} articles available`;
  }
}

function getCategoryCounts(items, categoryKey = "category") {
  const counts = {};

  items.forEach(item => {
    const category =
      item[categoryKey] || "Uncategorized";

    counts[category] = (counts[category] || 0) + 1;
  });

  return counts;
}

function renderCategoryBreakdown(counts) {
  const entries = Object.entries(counts)
    .sort((a, b) => b[1] - a[1]);

  if (!entries.length) {
    return `<p class="section-placeholder">No category data available yet.</p>`;
  }

  return `
    <div class="category-breakdown">
      ${entries.map(([category, count]) => `
        <div class="category-row">
          <span>${escapeHTML(category)}</span>
          <strong>${count.toLocaleString()}</strong>
        </div>
      `).join("")}
    </div>
  `;
}
