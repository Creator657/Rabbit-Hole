
/* ==========================================
   RABBIT HOLE
   Discovery engine
   ========================================== */

const DATA_URL = "data/news.json";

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
    Math.min(HOME_FEED_SIZE, availableRegular)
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
  const sources = new Set(
    stories
      .map(story => story.source_name)
      .filter(Boolean)
  );

  const hasFactData =
    Array.isArray(data.facts) ||
    Number.isFinite(Number(data.fact_count));

  const factTotal = Array.isArray(data.facts)
    ? data.facts.length
    : Number.isFinite(Number(data.fact_count))
      ? Number(data.fact_count)
      : null;

  elements.articleCount.textContent =
    stories.length.toLocaleString();

  elements.factCount.textContent =
    factTotal === null
      ? "—"
      : factTotal.toLocaleString();

  elements.sourceCount.textContent =
    sources.size.toLocaleString();

  elements.lastUpdated.textContent =
    `Last update: ${formatUpdateDate(newsGeneratedAt)}`;

  elements.factCount.title = hasFactData
    ? "Number of facts in the collection"
    : "Fact data is not connected yet";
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
  const sources = [...new Set(
    stories
      .map(story => story.source_name)
      .filter(Boolean)
  )].sort();

  let heading = "";
  let description = "";
  let breakdown = [];

  if (type === "articles") {
    heading = "Article collection";
    description = `${stories.length} articles in the current collection.`;
    breakdown = categoryBreakdown(stories);
  }

  if (type === "facts") {
    heading = "Fact collection";

    if (!facts.length) {
      description =
        "The current news feed doesn't contain a separate facts collection yet.";
    } else {
      description = `${facts.length} facts in the collection.`;
      breakdown = categoryBreakdown(facts);
    }
  }

  if (type === "sources") {
    heading = "Source directory";
    description = `${sources.length} credited sources in the article collection.`;
  }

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

    ${
      type === "sources"
        ? `
          <h3>Credited sources</h3>

          <ul class="source-list">
            ${sources.map(source => `
              <li>${escapeHTML(source)}</li>
            `).join("")}
          </ul>
        `
        : type !== "facts"
          ? `
            <h3>Credited sources</h3>

            <ul class="source-list">
              ${sources.map(source => `
                <li>${escapeHTML(source)}</li>
              `).join("")}
            </ul>
          `
          : ""
    }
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

async function loadNews() {
  try {
    const response = await fetch(
      `${DATA_URL}?t=${Date.now()}`
    );

    if (!response.ok) {
      throw new Error(
        `News file returned ${response.status}`
      );
    }

    const data = await response.json();

    stories = Array.isArray(data.stories)
      ? data.stories
      : [];

    facts = Array.isArray(data.facts)
      ? data.facts
      : [];

    newsGeneratedAt = data.generated_at || null;

    updateStats(data);

    if (!stories.length) {
      elements.featured.innerHTML = `
        <div class="loading-card">
          The news collection is empty.
          Try again after the collector runs.
        </div>
      `;

      elements.feed.innerHTML = "";
      return;
    }

    renderHome();
    updateSavedCount();

    if (currentView === "saved") {
      renderSaved();
    }

  } catch (error) {
    console.error(
      "Could not load Rabbit Hole news:",
      error
    );

    elements.featured.innerHTML = `
      <div class="loading-card">
        Couldn't load the news right now.
        Check that data/news.json exists and that
        the website is running through GitHub Pages.
      </div>
    `;

    elements.feed.innerHTML = "";
    elements.unexpectedFeed.innerHTML = "";
  }
}

/* ==========================================
   EVENT LISTENERS
   ========================================== */

document.addEventListener("click", event => {
  const actionElement = event.target.closest("[data-action]");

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
