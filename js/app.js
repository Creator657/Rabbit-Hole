
/* ==========================================
   RABBIT HOLE
   Discovery engine
   ========================================== */

/* ==========================================
   DATA URLS
   ========================================== */

const DATA_URL = "data/news.json";
const FACTS_URL = "data/facts.json";
const SOURCES_URL = "data/sources.json";
const STATUS_URL = "data/source_status.json";
const CHANGELOG_URL = "data/changelog.json";

/* ==========================================
   STORAGE KEYS
   ========================================== */

const STORAGE_KEYS = {
  saved: "rabbit-hole-saved",
  personalization: "rabbit-hole-personalization",
  trails: "rabbit-hole-trails",
  theme: "rabbit-hole-theme",
  history: "rabbit-hole-history",
  lastVisit: "rabbit-hole-last-visit",
  preferences: "rabbit-hole-preferences",
  changelogSeen: "rabbit-hole-changelog-seen"
};

/* ==========================================
   PAGINATION AND FEED SETTINGS
   ========================================== */

const INITIAL_PAGE_SIZE = 60;
const MAX_PAGE_SIZE = 75;
const LOAD_MORE_AMOUNT = 15;
const HOME_FEED_SIZE = 53;
const UNEXPECTED_SIZE = 6;

/* ==========================================
   CONTENT TYPES
   ========================================== */

const CONTENT_TYPES = {
  NEWS: "news",
  FACTS: "facts",
  QUESTIONS: "questions",
  QUIZZES: "quizzes",
  MINI_APPS: "mini-apps"
};

/* ==========================================
   APPLICATION VIEWS
   ========================================== */

const PAGE_CONFIG = {
  HOME: "home",
  DISCOVER: "discover",
  SAVED: "saved",
  CHANGELOG: "changelog"
};

/* ==========================================
   DISPLAY SETTINGS
   ========================================== */

const DISPLAY_CONFIG = {
  TOAST_DURATION: 3000,
  DEFAULT_PERSONALIZATION: "full",
  DEFAULT_THEME: "system"
};

/* ==========================================
   GLOBAL VARIABLES
   ========================================== */

// Main content
let stories = [];
let facts = [];
let publishers = [];
let sourceHealth = null;
let newsGeneratedAt = null;

// Saved content
let savedStories = loadStorage(STORAGE_KEYS.saved, []);
let trailHistory = loadStorage(STORAGE_KEYS.trails, []);

// Navigation
let currentView = "discover";

// Pagination
let pageLimit = INITIAL_PAGE_SIZE;
let currentPage = 1;

// Search and filtering
let searchQuery = "";
let filteredStories = [];
let filteredFacts = [];
let currentCategory = "all";
let currentSort = "recommended";

// Changelog
let changelogEntries = [];

// Statistics
let sourceStats = {};

// Notifications
let toastTimer;

/* ==========================================
   DOM ELEMENT REFERENCES
   ========================================== */

const elements = {
  // Welcome
  greeting: document.getElementById("greeting"),
  description: document.getElementById("welcome-description"),
  dailyLabel: document.getElementById("daily-label"),

  // Discovery feeds
  featured: document.getElementById("featured-story"),
  feed: document.getElementById("story-feed"),
  factFeed: document.getElementById("fact-feed"),
  feedCount: document.getElementById("feed-count"),
  unexpectedFeed: document.getElementById("unexpected-feed"),
  trails: document.getElementById("rabbit-hole-trails"),

  // Statistics
  articleCount: document.getElementById("article-count"),
  factCount: document.getElementById("fact-count"),
  sourceCount: document.getElementById("source-count"),
  lastUpdated: document.getElementById("last-updated"),

  // Saved content
  savedFeed: document.getElementById("saved-feed"),
  savedCount: document.getElementById("saved-count"),
  emptySaved: document.getElementById("empty-saved"),
  savedSort: document.getElementById("saved-sort"),

  // Views
  discoverView: document.getElementById("discover-view"),
  savedView: document.getElementById("saved-view"),
  changelogView: document.getElementById("changelog-view"),

  // Navigation
  homeButton: document.getElementById("home-button"),
  discoverButton: document.getElementById("discover-button"),
  secondaryHomeButton: document.getElementById("home-button-secondary"),
  savedButton: document.getElementById("saved-button"),
  settingsButton: document.getElementById("settings-button"),

  // Search and display
  searchInput: document.getElementById("search-input"),
  loadMoreButton: document.getElementById("load-more"),
  themeButton: document.getElementById("theme-button"),

  // Dialogs
  rabbitDialog: document.getElementById("rabbit-dialog"),
  rabbitContent: document.getElementById("rabbit-content"),
  statsDialog: document.getElementById("stats-dialog"),
  statsContent: document.getElementById("stats-content"),
  settingsDialog: document.getElementById("settings-dialog"),
  changelogDialog: document.getElementById("changelog-dialog"),
  changelogContent: document.getElementById("changelog-content"),

  // Notifications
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
  const value = localStorage.getItem(
    STORAGE_KEYS.personalization
  );

  return ["full", "limited", "none"].includes(value)
    ? value
    : DISPLAY_CONFIG.DEFAULT_PERSONALIZATION;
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
   THEME
   ========================================== */

function getTheme() {
  const theme = localStorage.getItem(STORAGE_KEYS.theme);

  return ["light", "dark", "system"].includes(theme)
    ? theme
    : DISPLAY_CONFIG.DEFAULT_THEME;
}

function setTheme(theme) {
  if (!["light", "dark", "system"].includes(theme)) return;

  localStorage.setItem(STORAGE_KEYS.theme, theme);

  applyTheme();
}

function applyTheme() {
  const theme = getTheme();

  const isDark = theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  document.documentElement.dataset.theme = isDark
    ? "dark"
    : "light";
}

// Automatically respond to system theme changes
const systemTheme = window.matchMedia(
  "(prefers-color-scheme: dark)"
);

systemTheme.addEventListener("change", () => {
  if (getTheme() === "system") {
    applyTheme();
  }
});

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

function getPersonalizedStories(input) {
  const mode = getPersonalization();
  const result = [...input];

  if (mode === "none") {
    return result.sort(
      (a, b) =>
        (Number(b.editorial_score) || 0) -
        (Number(a.editorial_score) || 0)
    );
  }

  const savedTopics = {};

  for (const saved of savedStories) {
    const story = stories.find(item => item.id === saved.id);

    if (story?.topic) {
      savedTopics[story.topic] =
        (savedTopics[story.topic] || 0) + 1;
    }
  }

  return result.sort((a, b) => {
    let scoreA = Number(a.editorial_score) || 0;
    let scoreB = Number(b.editorial_score) || 0;

    if (mode === "full") {
      const hour = new Date().getHours();

      const preferredTopics = hour < 12
        ? ["world", "technology"]
        : hour < 18
          ? ["science", "technology"]
          : ["discovery", "science", "culture"];

      if (preferredTopics.includes(a.topic)) scoreA += 2;
      if (preferredTopics.includes(b.topic)) scoreB += 2;
    }

    for (const topic of Object.keys(savedTopics)) {
      if (a.topic === topic) scoreA += savedTopics[topic] * 2;
      if (b.topic === topic) scoreB += savedTopics[topic] * 2;
    }

    return scoreB - scoreA;
  });
}

/* ==========================================
   SAVED DISCOVERIES
   ========================================== */

function getSavedRecord(id) {
  return savedStories.find(item => item.id === id);
}

function isSaved(id) {
  return Boolean(getSavedRecord(id));
}

function toggleSaved(id) {
  if (isSaved(id)) {
    savedStories = savedStories.filter(item => item.id !== id);
    showToast("Removed from your saved discoveries.");
  } else {
    savedStories.push({
      id,
      savedAt: Date.now()
    });

    showToast("Saved for another rabbit hole.");
  }

  saveSaved();

  if (currentView === "saved") {
    renderSaved();
  } else {
    renderHome();
  }

  // Refresh the open discovery so its save button stays accurate.
  if (elements.rabbitDialog.open) {
    const current = elements.rabbitContent.dataset.storyId;

    if (current) openRabbitHole(current, false);
  }
}

function updateSavedCount() {
  elements.savedCount.textContent = savedStories.length;
}

function saveButton(story) {
  const saved = isSaved(story.id);

  return `
    <button
      class="save-button ${saved ? "saved" : ""}"
      data-action="save"
      data-id="${escapeHTML(story.id)}"
      aria-label="${saved ? "Remove saved discovery" : "Save discovery"}"
      aria-pressed="${saved}"
    >
      ${saved ? "★ Saved" : "☆ Save"}
    </button>
  `;
}

/* ==========================================
   DATES AND CARD METADATA
   ========================================== */

function storyMeta(story) {
  const hasEventDate = Boolean(story.event_date);
  const displayedDate = hasEventDate
    ? story.event_date
    : story.published_at;

  const dateClass = hasEventDate
    ? "date-event"
    : "date-published";

  const addedDate = story.added_at || newsGeneratedAt;

  return `
    <div class="story-meta">
      <span class="story-topic topic-tag">
        ${escapeHTML(story.topic || "discovery")}
      </span>

      <span>${escapeHTML(story.source_name || "Unknown source")}</span>

      <span class="${dateClass}">
        ${hasEventDate ? "Event: " : ""}
        ${formatDate(displayedDate)}
      </span>
    </div>

    <div class="story-added-date">
      Added ${formatDate(addedDate)}
    </div>
  `;
}

/* ==========================================
   IMAGE SUPPORT
   ========================================== */

function storyImage(story, featured = false) {
  const imageURL = safeURL(story.image_url);

  if (!imageURL) return "";

  return `
    <img
      class="${featured ? "story-image featured-image" : "story-image"}"
      src="${escapeHTML(imageURL)}"
      alt=""
      loading="lazy"
      onerror="this.hidden=true"
    >
  `;
}

/* ==========================================
   STORY CARDS
   ========================================== */

function cardSummary(story) {
  return story.teaser ||
    story.summary ||
    "A new discovery is waiting. Follow the story to learn more.";
}

function renderStoryCard(story) {
  return `
    <article class="story-card">
      ${storyImage(story)}

      <div class="story-card-content">
        ${storyMeta(story)}

        <h3>${escapeHTML(story.title)}</h3>

        <p>${escapeHTML(cardSummary(story))}</p>

        <div class="card-actions">
          <button
            class="primary-button"
            data-action="rabbit"
            data-id="${escapeHTML(story.id)}"
          >
            Explore ↗
          </button>

          ${saveButton(story)}
        </div>
      </div>
    </article>
  `;
}

function renderFeatured(story) {
  if (!story) {
    elements.featured.innerHTML =
      '<div class="loading-card">No discoveries are available yet.</div>';
    return;
  }

  elements.featured.innerHTML = `
    <article class="featured-card">
      ${storyImage(story, true)}

      <div class="featured-inner">
        ${storyMeta(story)}

        <h2>${escapeHTML(story.title)}</h2>

        <p>${escapeHTML(cardSummary(story))}</p>

        <div class="card-actions">
          <button
            class="primary-button"
            data-action="rabbit"
            data-id="${escapeHTML(story.id)}"
          >
            Follow this rabbit hole ↗
          </button>

          ${saveButton(story)}
        </div>
      </div>
    </article>
  `;
}

/* ==========================================
   FACT COLLECTION
   ========================================== */

function renderFactCard(fact) {
  return `
    <article class="story-card fact-card">
      <div class="story-card-content">
        <div class="story-meta">
          <span class="story-topic topic-tag">${escapeHTML(fact.category || "fact")}</span>
          <span>${escapeHTML(fact.source_name || "Source unavailable")}</span>
        </div>
        <h3>${escapeHTML(fact.fact || fact.title || "Untitled fact")}</h3>
        <p>${escapeHTML(fact.explanation || "Open this fact to learn more.")}</p>
        <div class="card-actions">
          <button class="primary-button" data-action="fact" data-id="${escapeHTML(fact.id)}">Explore fact ↗</button>
        </div>
      </div>
    </article>`;
}

function renderFacts() {
  if (!elements.factFeed) return;
  elements.factFeed.innerHTML = facts.slice(0, 12).map(renderFactCard).join("");
  if (!facts.length) elements.factFeed.innerHTML = '<p class="section-placeholder">The facts collection is being prepared.</p>';
}

function openFact(id) {
  const fact = facts.find(item => item.id === id);
  if (!fact) return;
  const source = safeURL(fact.source_url);
  elements.rabbitContent.dataset.storyId = "";
  elements.rabbitContent.innerHTML = `
    <div class="eyebrow">A LITTLE SOMETHING TO KNOW</div>
    <div class="story-meta"><span class="story-topic topic-tag">${escapeHTML(fact.category || "fact")}</span><span>Checked ${escapeHTML(formatDate(fact.date_checked))}</span></div>
    <h2>${escapeHTML(fact.fact || fact.title || "Untitled fact")}</h2>
    <div class="rabbit-summary"><div class="eyebrow">THE DETAILS</div><p>${escapeHTML(fact.explanation || "")}</p></div>
    ${source ? `<p class="fact-credit">Source: <a href="${escapeHTML(source)}" target="_blank" rel="noopener noreferrer">${escapeHTML(fact.source_name || "Original source")} ↗</a></p>` : ""}
  `;
  if (!elements.rabbitDialog.open) elements.rabbitDialog.showModal();
}

/* ==========================================
   HOMEPAGE
   ========================================== */

function renderHome() {
  if (!stories.length) return;

  const ordered = getPersonalizedStories(stories);

  const featured = ordered[0];
  const remaining = ordered.slice(1);

  renderFeatured(featured);

  // Reserve a small section for unexpected discoveries.
  const unexpected = [...remaining]
    .sort((a, b) =>
      (Number(a.editorial_score) || 0) -
      (Number(b.editorial_score) || 0)
    )
    .slice(0, UNEXPECTED_SIZE);

  const unexpectedIds = new Set(
    unexpected.map(story => story.id)
  );

  const regular = remaining.filter(
    story => !unexpectedIds.has(story.id)
  );

  // The homepage has one shared 75-card ceiling.
  const availableRegular = Math.max(
    0,
    pageLimit - 1 - unexpected.length
  );

  const visibleRegular = regular.slice(
    0,
    Math.min(pageLimit - 1, availableRegular)
  );

  const visibleUnexpected = unexpected.slice(
    0,
    Math.max(0, pageLimit - 1 - visibleRegular.length)
  );

  elements.feed.innerHTML = visibleRegular
    .map(renderStoryCard)
    .join("");

  elements.unexpectedFeed.innerHTML = visibleUnexpected
    .map(renderStoryCard)
    .join("");

  elements.feedCount.textContent =
    `${visibleRegular.length} discoveries`;

  renderTrails();

  const displayed = 1 +
    visibleRegular.length +
    visibleUnexpected.length;

  renderLoadMore(
    "home-load-more",
    displayed,
    Math.min(75, ordered.length),
    () => {
      pageLimit = Math.min(
        pageLimit + LOAD_MORE_AMOUNT,
        MAX_PAGE_SIZE
      );

      renderHome();
    },
    elements.feed.parentElement
  );
}

/* ==========================================
   RECENT RABBIT HOLES
   ========================================== */

function recordTrail(story) {
  trailHistory = trailHistory.filter(
    item => item.id !== story.id
  );

  trailHistory.unshift({
    id: story.id,
    openedAt: Date.now()
  });

  trailHistory = trailHistory.slice(0, 30);

  saveTrails();
}

function renderTrails() {
  if (!elements.trails) return;

  const recent = trailHistory
    .map(record => stories.find(
      story => story.id === record.id
    ))
    .filter(Boolean)
    .slice(0, 4);

  if (!recent.length) {
    elements.trails.innerHTML = `
      <p class="section-placeholder">
        Your discoveries will start connecting here.
        Open a story to begin your first rabbit hole.
      </p>
    `;
    return;
  }

  elements.trails.innerHTML = recent.map(story => `
    <article class="trail-card">
      <h3>${escapeHTML(story.title)}</h3>

      <p>${escapeHTML(cardSummary(story))}</p>

      <button
        class="secondary-button"
        data-action="rabbit"
        data-id="${escapeHTML(story.id)}"
      >
        Continue exploring ↗
      </button>
    </article>
  `).join("");
}

/* ==========================================
   SAVED PAGE
   ========================================== */

function renderSaved() {
  const saved = savedStories
    .map(record => ({
      record,
      story: stories.find(item => item.id === record.id)
    }))
    .filter(item => item.story);

  if (elements.savedSort.value === "type") {
    saved.sort((a, b) =>
      (a.story.topic || "").localeCompare(
        b.story.topic || ""
      )
    );
  } else {
    saved.sort((a, b) =>
      b.record.savedAt - a.record.savedAt
    );
  }

  const visible = saved.slice(0, pageLimit);

  elements.savedFeed.innerHTML = visible
    .map(item => renderStoryCard(item.story))
    .join("");

  elements.emptySaved.hidden = saved.length !== 0;
  elements.savedFeed.hidden = saved.length === 0;

  renderLoadMore(
    "saved-load-more",
    visible.length,
    saved.length,
    () => {
      pageLimit = Math.min(
        pageLimit + LOAD_MORE_AMOUNT,
        MAX_PAGE_SIZE
      );

      renderSaved();
    },
    elements.savedFeed.parentElement
  );
}

/* ==========================================
   LOAD MORE
   ========================================== */

function renderLoadMore(id, displayed, total, callback, parent) {
  document.getElementById(id)?.remove();

  if (displayed >= total || displayed >= MAX_PAGE_SIZE) {
    return;
  }

  const button = document.createElement("button");

  button.id = id;
  button.className = "primary-button load-more-button";
  button.textContent =
    `Load more (${total - displayed} remaining)`;

  button.addEventListener("click", callback);

  parent.appendChild(button);
}

/* ==========================================
   OPEN A DISCOVERY
   ========================================== */

function openRabbitHole(id, record = true) {
  const story = stories.find(item => item.id === id);
  if (!story) return;

  if (record) recordTrail(story);

  const related = getRelatedStories(story);
  const sourceURL = safeURL(story.source_url);

  elements.rabbitContent.dataset.storyId = story.id;

  elements.rabbitContent.innerHTML = `
    ${storyImage(story, true)}

    ${storyMeta(story)}

    <h2>${escapeHTML(story.title)}</h2>

    <div class="rabbit-summary">
      <div class="eyebrow">THE STORY SO FAR</div>

      <p>
        ${escapeHTML(
          story.summary ||
          "This feed did not provide a description. Visit the original source for more information."
        )}
      </p>
    </div>

    <div class="eyebrow">KEEP EXPLORING</div>

    <p>
      Curiosity doesn't have to stop here.
      These other discoveries may take you somewhere interesting.
    </p>

    <div class="related-list">
      ${
        related.length
          ? related.map(item => `
              <a
                href="#"
                class="related-link"
                data-action="rabbit"
                data-id="${escapeHTML(item.id)}"
              >
                ${escapeHTML(item.title)} ↗
              </a>
            `).join("")
          : "<p>No related discoveries have appeared yet.</p>"
      }
    </div>

    <div class="card-actions">
      ${
        sourceURL
          ? `
            <a
              class="primary-button"
              href="${escapeHTML(sourceURL)}"
              target="_blank"
              rel="noopener noreferrer"
            >
              Read original story ↗
            </a>
          `
          : ""
      }

      ${saveButton(story)}
    </div>
  `;

  renderTrails();

  if (!elements.rabbitDialog.open) {
    elements.rabbitDialog.showModal();
  }
}

/* ==========================================
   RELATED DISCOVERIES
   ========================================== */

function getRelatedStories(story) {
  // Explicit IDs are preferred when the collector supplies them.
  if (Array.isArray(story.related)) {
    const linked = story.related
      .map(id => stories.find(item => item.id === id))
      .filter(item => item && item.id !== story.id);

    if (linked.length) return linked.slice(0, 4);
  }

  // Fallback: prefer same-topic discoveries.
  return stories
    .filter(item =>
      item.id !== story.id &&
      item.topic === story.topic
    )
    .slice(0, 4);
}

/* ==========================================
   LIVE STATISTICS
   ========================================== */

function updateStats(data) {
  const sourceCount = publishers.length;
  const workingCount =
    sourceHealth?.working_publishers ??
    data.working_publisher_count ??
    null;

  elements.articleCount.textContent =
    stories.length.toLocaleString();

  elements.factCount.textContent =
    facts.length.toLocaleString();

  elements.sourceCount.textContent =
    sourceCount.toLocaleString();

  elements.lastUpdated.textContent =
    `Last update: ${formatUpdateDate(newsGeneratedAt)}`;

  elements.sourceCount.title = workingCount === null
    ? `${sourceCount} configured publishers; health check not run yet`
    : `${workingCount} of ${sourceCount} publishers currently have at least one working feed`;
}

function categoryBreakdown(items) {
  const categories = {};

  for (const item of items) {
    const category =
      item.category || item.topic || "Uncategorized";

    categories[category] =
      (categories[category] || 0) + 1;
  }

  return Object.entries(categories)
    .sort((a, b) => b[1] - a[1]);
}

function openStats(type) {
  let heading = "";
  let description = "";
  let breakdown = [];
  let credits = [];

  if (type === "articles") {
    heading = "Article collection";
    description =
      `${stories.length} articles currently appear in the latest collection.`;

    breakdown = categoryBreakdown(stories);

    credits = [...new Map(
      stories
        .filter(s => s.source_name)
        .map(s => [
          s.source_id || s.source_name,
          { name: s.source_name, url: s.source_url }
        ])
    ).values()];

  } else if (type === "facts") {
    heading = "Fact collection";
    description =
      `${facts.length} independently stored facts, grouped by subject and linked to their sources.`;

    breakdown = categoryBreakdown(facts);

    credits = [...new Map(
      facts
        .filter(f => f.source_name)
        .map(f => [
          f.source_name,
          { name: f.source_name, url: f.source_url }
        ])
    ).values()];

  } else {
    heading = "Source directory";

    const working =
      sourceHealth?.working_publishers ?? null;

    description = working === null
      ? `${publishers.length} distinct publishers are configured. Feed health will appear after the collector runs.`
      : `${publishers.length} distinct publishers configured; ${working} had at least one working feed at the last check.`;

    credits = publishers
      .map(p => ({ name: p.name, url: p.website }))
      .sort((a, b) => a.name.localeCompare(b.name));

    breakdown = categoryBreakdown(
      publishers.map(p => ({ category: p.category }))
    );
  }

  const creditList = credits.map(source => {
    const url = safeURL(source.url);

    return `<li>${
      url
        ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(source.name)} ↗</a>`
        : escapeHTML(source.name)
    }</li>`;
  }).join("");

  elements.statsContent.innerHTML = `
    <div class="eyebrow">BEHIND THE COLLECTION</div>

    <h2>${escapeHTML(heading)}</h2>

    <p>${escapeHTML(description)}</p>

    ${
      breakdown.length
        ? `
          <h3>Category breakdown</h3>

          <div class="stats-breakdown">
            ${breakdown.map(([category, count]) => `
              <div class="stats-breakdown-row">
                <span>${escapeHTML(category)}</span>
                <strong>${count}</strong>
              </div>
            `).join("")}
          </div>
        `
        : ""
    }

    <h3>
      ${type === "sources"
        ? "Publisher directory"
        : "Credited sources"}
    </h3>

    <ul class="source-list">
      ${creditList || "<li>No source credits available yet.</li>"}
    </ul>
  `;

  if (!elements.statsDialog.open) {
    elements.statsDialog.showModal();
  }
}

/* ==========================================
   SETTINGS
   ========================================== */

function setupSettings() {
  const current = getPersonalization();

  const radio = document.querySelector(
    `input[name="personalization"][value="${current}"]`
  );

  if (radio) radio.checked = true;
}

/* ==========================================
   TOAST
   ========================================== */

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");

  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("show");
  }, 2400);
}

/* ==========================================
   NAVIGATION
   ========================================== */

function switchView(view) {
  currentView = view;
  pageLimit = INITIAL_PAGE_SIZE;

  const showingSaved = view === "saved";

  elements.discoverView.hidden = showingSaved;
  elements.savedView.hidden = !showingSaved;

  elements.discoverButton?.classList.toggle(
    "active",
    !showingSaved
  );

  elements.homeButton?.classList.toggle(
    "active",
    !showingSaved
  );

  elements.secondaryHomeButton?.classList.toggle(
    "active",
    !showingSaved
  );

  elements.savedButton.classList.toggle(
    "active",
    showingSaved
  );

  if (showingSaved) {
    renderSaved();
  } else {
    renderHome();
  }

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

/* ==========================================
   LOAD NEWS DATA
   ========================================== */

async function loadJSON(url, fallback) {
  try {
    const response = await fetch(`${url}?t=${Date.now()}`);

    if (!response.ok) {
      throw new Error(`${url} returned ${response.status}`);
    }

    return await response.json();

  } catch (error) {
    console.warn(`Could not load ${url}:`, error);
    return fallback;
  }
}

async function loadNews() {
  try {
    const [
      newsData,
      factsData,
      sourcesData,
      healthData
    ] = await Promise.all([
      loadJSON(DATA_URL, { stories: [] }),
      loadJSON(FACTS_URL, { facts: [] }),
      loadJSON(SOURCES_URL, { publishers: [] }),
      loadJSON(STATUS_URL, null)
    ]);

    stories = Array.isArray(newsData.stories)
      ? newsData.stories
      : [];

    facts = Array.isArray(factsData.facts)
      ? factsData.facts
      : [];

    publishers = Array.isArray(sourcesData.publishers)
      ? sourcesData.publishers
      : [];

    sourceHealth = healthData;
    newsGeneratedAt = newsData.generated_at || null;

    updateStats(newsData);
    renderFacts();

    if (!stories.length) {
      elements.featured.innerHTML =
        '<div class="loading-card">No articles are available yet. Run the news collector to fill this collection.</div>';

      elements.feed.innerHTML = "";
      elements.unexpectedFeed.innerHTML = "";

    } else {
      renderHome();
    }

    updateSavedCount();

    if (currentView === "saved") {
      renderSaved();
    }

  } catch (error) {
    console.error("Could not load Rabbit Hole data:", error);

    elements.featured.innerHTML =
      '<div class="loading-card">Could not load the collection. Check that the data files exist and that the site is running through GitHub Pages.</div>';
  }
}

/* ==========================================
   EVENT LISTENERS
   ========================================== */

document.addEventListener("click", event => {
  const actionElement =
    event.target.closest("[data-action]");

  if (actionElement) {
    const action = actionElement.dataset.action;
    const id = actionElement.dataset.id;

    if (action === "save") {
      toggleSaved(id);
      return;
    }

    if (action === "rabbit") {
      event.preventDefault();
      openRabbitHole(id);
      return;
    }

    if (action === "fact") {
      event.preventDefault();
      openFact(id);
      return;
    }
  }

  const closeButton = event.target.closest(
    "[data-close-dialog], [data-close]"
  );

  if (closeButton) {
    if (closeButton.dataset.closeDialog !== undefined) {
      closeButton.closest("dialog")?.close();
    } else {
      document.getElementById(
        closeButton.dataset.close
      )?.close();
    }
  }
});

elements.homeButton?.addEventListener("click", () => {
  switchView("discover");
});

elements.discoverButton?.addEventListener("click", () => {
  switchView("discover");
});

elements.secondaryHomeButton?.addEventListener("click", () => {
  switchView("discover");
});

elements.savedButton.addEventListener("click", () => {
  switchView("saved");
});

elements.settingsButton.addEventListener("click", () => {
  setupSettings();
  elements.settingsDialog.showModal();
});

document.getElementById("close-settings")
  ?.addEventListener("click", () => {
    elements.settingsDialog.close();
  });

document.getElementById("back-to-discover")
  ?.addEventListener("click", () => {
    switchView("discover");
  });

elements.savedSort.addEventListener("change", () => {
  pageLimit = INITIAL_PAGE_SIZE;
  renderSaved();
});

document.querySelectorAll("[data-stat]").forEach(button => {
  button.addEventListener("click", () => {
    openStats(button.dataset.stat);
  });
});

for (const dialog of [
  elements.rabbitDialog,
  elements.statsDialog,
  elements.settingsDialog
]) {
  dialog.addEventListener("click", event => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
}

/* ==========================================
   STARTUP
   ========================================== */

updateWelcome();
updateSavedCount();
loadNews();
