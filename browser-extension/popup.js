// The popup never holds the API token: it asks the extension's service worker, which signs in
// from the browser's own Apply Pilot session and makes every call.
const PANEL_CHANNEL = "apply-pilot-panel/v1";
const byId = (id) => document.getElementById(id);
const panels = ["job", "settings"];
const WENT_WRONG = "Something went wrong in Apply Pilot. Wait a minute, then try again.";
let savedJobPath = null;

// An error whose words are meant for the user. Any other (Chrome's own, say) reads as WENT_WRONG.
class PlainError extends Error {
  constructor(message, code = null) {
    super(message);
    this.code = code;
  }
}

const plainMessage = (error) => (error instanceof PlainError ? error.message : WENT_WRONG);
const showError = (error) => setStatus(plainMessage(error), true);

function setStatus(message, isError = false) {
  const status = byId("status");
  status.textContent = message;
  status.style.color = isError ? "#b91c1c" : "#475569";
}

function selectPanel(name) {
  for (const panel of panels) {
    byId(`${panel}-tab`).classList.toggle("active", panel === name);
    byId(`${panel}-panel`).classList.toggle("active", panel === name);
  }
  setStatus("");
}

async function ask(request) {
  const response = await chrome.runtime.sendMessage({ channel: PANEL_CHANNEL, ...request });
  if (response && response.error) throw new PlainError(response.message || WENT_WRONG, response.error);
  return response;
}

function extractJobFromPage() {
  function stripHtml(value) {
    const doc = new DOMParser().parseFromString(String(value || ""), "text/html");
    return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
  }

  function findJobPosting(value) {
    if (!value || typeof value !== "object") return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findJobPosting(item);
        if (found) return found;
      }
      return null;
    }
    const type = value["@type"];
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) return value;
    if (value["@graph"]) return findJobPosting(value["@graph"]);
    return null;
  }

  function firstText(selectors) {
    for (const selector of selectors) {
      const text = document.querySelector(selector)?.textContent?.trim();
      if (text) return text;
    }
    return "";
  }

  function locationFromStructured(job) {
    const location = Array.isArray(job?.jobLocation) ? job.jobLocation[0] : job?.jobLocation;
    const address = location?.address || location;
    if (typeof address === "string") return address;
    return [address?.addressLocality, address?.addressRegion, address?.addressCountry]
      .filter(Boolean)
      .join(", ");
  }

  let structured = null;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      structured = findJobPosting(JSON.parse(script.textContent || "null"));
      if (structured) break;
    } catch {
      // Ignore malformed third-party JSON-LD and continue with visible content.
    }
  }

  const title = String(structured?.title || firstText(["h1", "[itemprop='title']"]) || document.title).trim();
  const company = String(
    structured?.hiringOrganization?.name ||
      firstText(["[itemprop='hiringOrganization']", "[data-testid*='company']", ".company-name"]) ||
      document.querySelector("meta[property='og:site_name']")?.getAttribute("content") ||
      ""
  ).trim();
  const structuredDescription = stripHtml(structured?.description || structured?.responsibilities || "");
  const visibleDescription = firstText([
    "[itemprop='description']",
    "[data-testid*='job-description']",
    ".job-description",
    "main",
    "article"
  ]);
  const description = (structuredDescription || visibleDescription).slice(0, 50000);
  const jobLocation = String(
    locationFromStructured(structured) ||
      firstText(["[itemprop='jobLocation']", "[data-testid*='location']", ".job-location"])
  ).trim();
  const pageText = `${title} ${jobLocation} ${description.slice(0, 4000)}`.toLowerCase();
  const remoteStatus = structured?.jobLocationType === "TELECOMMUTE" || /\bremote\b/.test(pageText)
    ? "Remote"
    : /\bhybrid\b/.test(pageText)
      ? "Hybrid"
      : "";
  const canonical = document.querySelector("link[rel='canonical']")?.href;
  const salary = structured?.baseSalary?.value || structured?.estimatedSalary?.value;
  const salaryUnit = String(structured?.baseSalary?.value?.unitText || structured?.baseSalary?.unitText || "").toUpperCase();
  const annualSalary = !salaryUnit || salaryUnit === "YEAR";

  return {
    title,
    company,
    location: jobLocation,
    remoteStatus,
    sourceUrl: canonical || window.location.href,
    applyUrl: structured?.url || canonical || window.location.href,
    datePosted: structured?.datePosted || "",
    salaryMin: annualSalary ? salary?.minValue || salary?.value || "" : "",
    salaryMax: annualSalary ? salary?.maxValue || salary?.value || "" : "",
    description
  };
}

async function extractActiveJob() {
  setStatus("Reading the active tab...");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // Chrome refuses some pages (its own, the Web Store): those can't be read either.
  const results = tab?.id && /^https?:/.test(tab.url || "")
    ? await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractJobFromPage }).catch(() => null)
    : null;
  const job = results?.[0]?.result;
  if (!job) throw new PlainError("Apply Pilot can't read this page. Open a job post in this tab, then try again.");

  byId("title").value = job.title || "";
  byId("company").value = job.company || "";
  byId("location").value = job.location || "";
  byId("remote-status").value = job.remoteStatus || "";
  byId("source-url").value = job.sourceUrl || tab.url;
  byId("apply-url").value = job.applyUrl || job.sourceUrl || tab.url;
  byId("date-posted").value = String(job.datePosted || "").slice(0, 10);
  byId("salary-min").value = job.salaryMin || "";
  byId("salary-max").value = job.salaryMax || "";
  byId("description").value = job.description || "";
  setStatus("Review every field, then save the job.");
}

async function saveJob(event) {
  event.preventDefault();
  const button = byId("save");
  button.disabled = true;
  setStatus("Saving reviewed job...");

  try {
    const json = await ask({
      request: "CAPTURE_JOB",
      job: {
        title: byId("title").value,
        company: byId("company").value,
        location: byId("location").value,
        remoteStatus: byId("remote-status").value || undefined,
        sourceUrl: byId("source-url").value,
        applyUrl: byId("apply-url").value,
        datePosted: byId("date-posted").value || undefined,
        salaryMin: byId("salary-min").value ? Number(byId("salary-min").value) : undefined,
        salaryMax: byId("salary-max").value ? Number(byId("salary-max").value) : undefined,
        description: byId("description").value
      }
    });
    savedJobPath = json.path;
    byId("open-job").classList.remove("hidden");
    setStatus(`Saved ${json.job.title} at ${json.job.company}. No application was submitted.`);
  } finally {
    button.disabled = false;
  }
}

// What Setup says about the connection, and the one button that goes with it.
function showConnection(message, button) {
  byId("connection").textContent = message;
  for (const id of ["open-app", "connect", "sign-out"]) byId(id).classList.toggle("hidden", id !== button);
}

function showConnected() {
  showConnection("Connected. Press Apply on a job's Apply page and the form fills itself.", "sign-out");
}

function showTryAgain(error) {
  byId("connect").textContent = "Try again";
  showConnection(plainMessage(error), "connect");
}

// Signs the extension in from this browser's own Apply Pilot session.
async function connect() {
  showConnection("Connecting to Apply Pilot…", null);
  try {
    await ask({ request: "CONNECT" });
    showConnected();
    return true;
  } catch (error) {
    if (error.code === "SIGNED_OUT") showConnection("Sign in to Apply Pilot in this browser, then open this again.", "open-app");
    else showTryAgain(error);
    return false;
  }
}

function showSignedOut() {
  byId("connect").textContent = "Connect";
  showConnection("The extension is signed out. It connects again when you press Connect, save a job or press Apply.", "connect");
}

async function openInApplyPilot(path) {
  const { appOrigin } = await ask({ request: "STATUS" });
  await chrome.tabs.create({ url: `${appOrigin}${path}` });
}

async function initialize() {
  for (const panel of panels) byId(`${panel}-tab`).addEventListener("click", () => selectPanel(panel));
  byId("extract").addEventListener("click", () => extractActiveJob().catch(showError));
  byId("job-form").addEventListener("submit", (event) => saveJob(event).catch(showError));
  byId("connect").addEventListener("click", connect);
  byId("sign-out").addEventListener("click", () => ask({ request: "SIGN_OUT" }).then(showSignedOut).catch(showError));
  byId("save-origin").addEventListener("click", () => ask({ request: "SET_APP_ORIGIN", appOrigin: byId("app-url").value.trim().replace(/\/$/, "") })
    .then(connect)
    .catch(showError));
  byId("open-app").addEventListener("click", () => openInApplyPilot("/login").catch(showError));
  byId("open-job").addEventListener("click", () => openInApplyPilot(savedJobPath).catch(showError));

  const status = await ask({ request: "STATUS" });
  byId("app-url").value = status.appOrigin;
  byId("address").classList.toggle("hidden", !status.development);
  if (status.connected) return showConnected();
  if (status.signedOut) showSignedOut();
  else if (await connect()) return;
  selectPanel("settings");
}

initialize().catch((error) => {
  showTryAgain(error);
  selectPanel("settings");
});
