
const DATA_URL = "data/news.json";

const STORAGE_KEYS = {
  saved: "rabbit-hole-saved",
  personalization: "rabbit-hole-personalization"
};

let stories = [];
let savedStories = loadSaved();
let currentView = "discover";
let toastTimer;

const elements = {
  greeting: document.getElementById("greeting"),
  description: document.getElementById("welcome-description"),
  dailyLabel: document.getElementById("daily-label"),
  featured: document.getElementById("featured-story"),
  feed: document.getElementById("story-feed"),
  feedCount: document.getElementById("feed-count"),
  savedFeed: document.getElementById("saved-feed"),
  savedCount: document.getElementById("saved-count"),
  emptySaved: document.getElementById("empty-saved"),
  discoverView: document.getElementById("discover-view"),
  savedView: document.getElementById("saved-view"),
  homeButton: document.getElementById("home-button"),
  savedButton: document.getElementById("saved-button"),
  settingsButton: document.getElementById("settings-button"),
  rabbitDialog: document.getElementById("rabbit-dialog"),
  rabbitContent: document.getElementById("rabbit-content"),
  settingsDialog: document.getElementById("settings-dialog"),
  savedSort: document.getElementById("saved-sort"),
  toast: document.getElementById("toast")
};

function loadSaved() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEYS.saved));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function saveSaved() {
  localStorage.setItem(
    STORAGE_KEYS.saved,
    JSON.stringify(savedStories)
  );
  updateSavedCount();
}

function getPersonalization() {
  return localStorage.getItem(STORAGE_KEYS.personalization) || "full";
}

function setPersonalization(value) {
  localStorage.setItem(STORAGE_KEYS.personalization, value);
  updateWelcome();
  renderFeed();
  showToast("Your preferences have been updated.");
}

function escapeHTML(value) {
  return String(value || "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function safeURL(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "#";
  } catch {
    return "#";
  }
}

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
    renderFeed();
  }
}

function updateSavedCount() {
  elements.savedCount.textContent = savedStories.length;
}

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
  const message = options[day % options.length];

  elements.greeting.textContent = message;

  if (personalization === "none") {
    elements.dailyLabel.textContent = "THE DAILY DISCOVERY";
    elements.description.textContent =
      "A collection of interesting things from around the world.";
  } else if (personalization === "limited") {
    elements.dailyLabel.textContent = "YOUR DAILY DETOUR";
    elements.description.textContent =
      "A few discoveries, with a little influence from what you've saved.";
  } else {
    elements.dailyLabel.textContent = "YOUR DAILY DETOUR";
    elements.description.textContent =
      period === "night"
        ? "A few curious discoveries for the late-night explorer."
        : "A little something interesting, picked for your curiosity.";
  }
}

function getPersonalizedStories(input) {
  const mode = getPersonalization();
  const result = [...input];

  if (mode === "none") {
    return result;
  }

  const savedTopics = {};

  for (const saved of savedStories) {
    const story = stories.find(item => item.id === saved.id);
    if (story) {
      savedTopics[story.topic] = (savedTopics[story.topic] || 0) + 1;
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
      scoreA += a.topic === topic ? savedTopics[topic] * 2 : 0;
      scoreB += b.topic === topic ? savedTopics[topic] * 2 : 0;
    }

    return scoreB - scoreA;
  });
}

function formatDate(value) {
  if (!value) return "Recently published";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Recently published";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric"
  }).format(date);
}

function storyMeta(story) {
  return `
    <div class="story-meta">
      <span class="topic-tag">${escapeHTML(story.topic || "discovery")}</span>
      <span>${escapeHTML(story.source_name || "Unknown source")}</span>
      <span>·</span>
      <span>${formatDate(story.published_at)}</span>
    </div>
  `;
}

function saveButton(story) {
  const saved = isSaved(story.id);

  return `
    <button
      class="save-button ${saved ? "saved" : ""}"
      data-action="save"
      data-id="${escapeHTML(story.id)}"
      aria-label="${saved ? "Remove saved story" : "Save story"}"
      aria-pressed="${saved}"
    >
      ${saved ? "★ Saved" : "☆ Save"}
    </button>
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
      <div class="featured-inner">
        ${storyMeta(story)}
        <h2>${escapeHTML(story.title)}</h2>
        <p>${escapeHTML(story.summary || "A new discovery is waiting. Follow the original source to learn more.")}</p>
        <div class="card-actions">
          <button class="primary-button" data-action="rabbit" data-id="${escapeHTML(story.id)}">
            Follow this rabbit hole ↗
          </button>
          ${saveButton(story)}
        </div>
      </div>
    </article>
  `;
}

function renderStoryCard(story) {
  return `
    <article class="story-card">
      ${storyMeta(story)}
      <h3>${escapeHTML(story.title)}</h3>
      <p>${escapeHTML(story.summary || "Discover the story at its original source.")}</p>
      <div class="card-actions">
        <button class="primary-button" data-action="rabbit" data-id="${escapeHTML(story.id)}">
          Explore ↗
        </button>
        ${saveButton(story)}
      </div>
    </article>
  `;
}

function renderFeed() {
  if (!stories.length) return;

  const ordered = getPersonalizedStories(stories);
  const featured = ordered[0];
  const remaining = ordered.filter(story => story.id !== featured.id);

  renderFeatured(featured);

  elements.feed.innerHTML = remaining
    .map(renderStoryCard)
    .join("");

  elements.feedCount.textContent =
    `${remaining.length} more discoveries`;
}

function renderSaved() {
  const saved = savedStories
    .map(record => ({
      record,
      story: stories.find(item => item.id === record.id)
    }))
    .filter(item => item.story);

  if (elements.savedSort.value === "type") {
    saved.sort((a, b) =>
      (a.story.topic || "").localeCompare(b.story.topic || "")
    );
  } else {
    saved.sort((a, b) =>
      b.record.savedAt - a.record.savedAt
    );
  }

  elements.savedFeed.innerHTML = saved
    .map(item => renderStoryCard(item.story))
    .join("");

  elements.emptySaved.hidden = saved.length !== 0;
  elements.savedFeed.hidden = saved.length === 0;
}

function openRabbitHole(id) {
  const story = stories.find(item => item.id === id);
  if (!story) return;

  const related = stories
    .filter(item => item.id !== id && item.topic === story.topic)
    .slice(0, 3);

  const sourceURL = safeURL(story.source_url);

  elements.rabbitContent.innerHTML = `
    ${storyMeta(story)}
    <h2>${escapeHTML(story.title)}</h2>

    <div class="rabbit-summary">
      <div class="eyebrow">THE STORY SO FAR</div>
      <p>${escapeHTML(story.summary || "This feed did not provide a description. Visit the original source for the full story.")}</p>
    </div>

    <div class="eyebrow">KEEP EXPLORING</div>
    <p>Curiosity doesn't have to stop here. These other discoveries may take you somewhere interesting.</p>

    <div class="related-list">
      ${
        related.length
          ? related.map(item => `
              <a href="#" class="related-link" data-action="rabbit" data-id="${escapeHTML(item.id)}">
                ${escapeHTML(item.title)} ↗
              </a>
            `).join("")
          : '<p>No related discoveries have appeared yet.</p>'
      }
    </div>

    <div class="card-actions">
      <a class="primary-button" href="${escapeHTML(sourceURL)}" target="_blank" rel="noopener noreferrer">
        Read original story ↗
      </a>
      ${saveButton(story)}
    </div>
  `;

  if (!elements.rabbitDialog.open) {   elements.rabbitDialog.showModal(); }
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("show");
  }, 2400);
}

function switchView(view) {
  currentView = view;

  const showingSaved = view === "saved";

  elements.discoverView.hidden = showingSaved;
  elements.savedView.hidden = !showingSaved;

  elements.homeButton.classList.toggle("active", !showingSaved);
  elements.savedButton.classList.toggle("active", showingSaved);

  if (showingSaved) renderSaved();
}

function setupSettings() {
  const current = getPersonalization();
  const radio = document.querySelector(
    `input[name="personalization"][value="${current}"]`
  );

  if (radio) radio.checked = true;

  document.querySelectorAll('input[name="personalization"]').forEach(input => {
    input.addEventListener("change", () => {
      setPersonalization(input.value);
    });
  });
}

async function loadNews() {
  try {
    const response = await fetch(`${DATA_URL}?t=${Date.now()}`);

    if (!response.ok) {
      throw new Error(`News file returned ${response.status}`);
    }

    const data = await response.json();

    stories = Array.isArray(data.stories) ? data.stories : [];

    if (!stories.length) {
      elements.featured.innerHTML =
        '<div class="loading-card">The news collection is empty. Try again after the collector runs.</div>';
      elements.feed.innerHTML = "";
      return;
    }

    renderFeed();
    updateSavedCount();

    if (currentView === "saved") renderSaved();

  } catch (error) {
    console.error("Could not load Rabbit Hole news:", error);

    elements.featured.innerHTML = `
      <div class="loading-card">
        Couldn't load the news right now. Check that data/news.json exists
        and that the website is running through GitHub Pages.
      </div>
    `;
    elements.feed.innerHTML = "";
  }
}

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

  const closeButton = event.target.closest("[data-close]");

  if (closeButton) {
    document.getElementById(closeButton.dataset.close)?.close();
  }
});

elements.homeButton.addEventListener("click", () => {
  switchView("discover");
});

elements.savedButton.addEventListener("click", () => {
  switchView("saved");
});

elements.settingsButton.addEventListener("click", () => {
  setupSettings();
  elements.settingsDialog.showModal();
});

document.getElementById("close-settings").addEventListener("click", () => {
  elements.settingsDialog.close();
});

document.getElementById("back-to-discover").addEventListener("click", () => {
  switchView("discover");
});

elements.savedSort.addEventListener("change", renderSaved);

elements.rabbitDialog.addEventListener("click", event => {
  if (event.target === elements.rabbitDialog) {
    elements.rabbitDialog.close();
  }
});

elements.settingsDialog.addEventListener("click", event => {
  if (event.target === elements.settingsDialog) {
    elements.settingsDialog.close();
  }
});

updateWelcome();
updateSavedCount();
loadNews();
