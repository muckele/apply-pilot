// The popup never holds the API token: it asks the extension's service worker, which signs in
// from the browser's own Apply Pilot session and makes every call.
const PANEL_CHANNEL = "apply-pilot-panel/v1";
const byId = (id) => document.getElementById(id);
const panels = ["job", "settings"];
let savedJobPath = null;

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
  if (response && response.error) {
    const error = new Error(response.message || response.error);
    error.code = response.error;
    throw error;
  }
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
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) throw new Error("Open a public HTTP or HTTPS job page first.");

  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractJobFromPage });
  const job = results[0]?.result;
  if (!job) throw new Error("No job information could be read from this page.");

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
        description: byId("description").value,
        runMatch: byId("run-match").checked
      }
    });
    savedJobPath = json.path;
    byId("open-job").classList.remove("hidden");
    setStatus(`Saved ${json.job.title} at ${json.job.company}. No application was submitted.`);
  } finally {
    button.disabled = false;
  }
}

async function showConnection() {
  const status = await ask({ request: "STATUS" });
  byId("app-url").value = status.appOrigin;
  byId("connection").textContent = status.connected
    ? `Connected to ${status.appOrigin}.`
    : `Not connected to ${status.appOrigin} yet.`;
  return status;
}

async function connect() {
  setStatus("Connecting...");
  try {
    await ask({ request: "CONNECT" });
    byId("open-app").classList.add("hidden");
    await showConnection();
    setStatus("Connected. Press Apply on a job's Apply page and the form fills itself.");
  } catch (error) {
    if (error.code === "SIGNED_OUT") {
      byId("open-app").classList.remove("hidden");
      throw new Error("Sign in to Apply Pilot in this browser first, then press Connect again.");
    }
    throw error;
  }
}

async function initialize() {
  for (const panel of panels) byId(`${panel}-tab`).addEventListener("click", () => selectPanel(panel));
  byId("extract").addEventListener("click", () => extractActiveJob().catch((error) => setStatus(error.message, true)));
  byId("job-form").addEventListener("submit", (event) => saveJob(event).catch((error) => setStatus(error.message, true)));
  byId("connect").addEventListener("click", () => connect().catch((error) => setStatus(error.message, true)));
  byId("sign-out").addEventListener("click", () => ask({ request: "SIGN_OUT" })
    .then(showConnection)
    .then(() => setStatus("This browser is signed out of the extension."))
    .catch((error) => setStatus(error.message, true)));
  byId("save-origin").addEventListener("click", () => ask({ request: "SET_APP_ORIGIN", appOrigin: byId("app-url").value.trim().replace(/\/$/, "") })
    .then(showConnection)
    .then(() => setStatus("Address saved. Press Connect."))
    .catch((error) => setStatus(error.message, true)));
  byId("open-app").addEventListener("click", async () => {
    const { appOrigin } = await ask({ request: "STATUS" });
    await chrome.tabs.create({ url: `${appOrigin}/login` });
  });
  byId("open-job").addEventListener("click", async () => {
    const { appOrigin } = await ask({ request: "STATUS" });
    if (savedJobPath) await chrome.tabs.create({ url: `${appOrigin}${savedJobPath}` });
  });

  const status = await showConnection();
  selectPanel(status.connected ? "job" : "settings");
}

initialize().catch((error) => setStatus(error.message, true));
