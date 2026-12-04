import assert from "node:assert/strict";
import { test } from "node:test";

import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { ApplicationDetailsForm } from "@/components/application-details-form";
import { buildApplicationDetailsView } from "@/lib/application-details";
import { buildPlaceView, buildWorkEligibilityView } from "@/lib/application-details-answers";
import { normalizeText } from "@/lib/normalize";
import { SIGN_UP_VAULT_ENTRIES, sponsorshipEntry, workAuthorizationEntry, type VaultEntry } from "@/lib/sign-up/vault";

type FetchHandler = (input: string, init?: RequestInit) => Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const INITIAL = buildApplicationDetailsView({
  contactInfo: { name: "Alex Rivera", email: "alex@example.test", linkedin: "linkedin.com/in/alex-example" },
  rows: []
});
// An older account: no sign-up rows, a profile location, nothing answered about work eligibility.
const INITIAL_PLACE = buildPlaceView({ rows: [], profileLocation: "Dallas, TX", contactInfo: null });
const INITIAL_WORK = buildWorkEligibilityView({ rows: [], country: "United States" });

function savedRow(id: string, entry: VaultEntry, answer: string) {
  return { id, ...entry, normalizedQuestion: normalizeText(entry.question), answer, sensitive: false, isActive: true };
}

async function mount(handler: FetchHandler, initial: {
  place?: ReturnType<typeof buildPlaceView>;
  workEligibility?: ReturnType<typeof buildWorkEligibilityView>;
} = {}) {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "https://app.example.com/settings/application-details" });
  const container = dom.window.document.getElementById("root");
  assert.ok(container);
  // react-dom's fallback input listener calls the IE-only attachEvent/detachEvent. In JSDOM they
  // throw, which leaves the previous test's input watched and this test's typing unseen.
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  const prior = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom.window, self: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, Event: dom.window.Event, MouseEvent: dom.window.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true
  })) {
    prior.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const calls: Array<{ input: string; init?: RequestInit }> = [];
  const priorFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  Object.defineProperty(globalThis, "fetch", {
    configurable: true, writable: true,
    value: (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ input: String(input), init });
      return handler(String(input), init);
    }
  });
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(ApplicationDetailsForm, {
      initialDetails: INITIAL,
      initialPlace: initial.place ?? INITIAL_PLACE,
      initialWorkEligibility: initial.workEligibility ?? INITIAL_WORK
    }));
  });
  return {
    container, calls,
    text(selector: string) {
      return container.querySelector(selector)?.textContent ?? "";
    },
    async click(selector: string) {
      const target = container.querySelector<HTMLElement>(selector);
      assert.ok(target, `missing ${selector}`);
      await act(async () => { target.click(); });
    },
    checked(selector: string) {
      return container.querySelector<HTMLInputElement>(selector)?.checked ?? null;
    },
    async choose(selector: string, value: string) {
      const select = container.querySelector<HTMLSelectElement>(selector);
      assert.ok(select, `missing ${selector}`);
      await act(async () => {
        select.value = value;
        select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
    },
    async type(selector: string, value: string) {
      const input = container.querySelector<HTMLInputElement>(selector);
      assert.ok(input, `missing ${selector}`);
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set;
      // react-dom was imported before this JSDOM window existed, so it uses its fallback
      // text-input listener (focus plus key events) instead of "input" events.
      await act(async () => {
        input.focus();
        setter?.call(input, value);
        input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { bubbles: true }));
      });
    },
    async cleanup() {
      await act(async () => { root.unmount(); });
      if (priorFetch) Object.defineProperty(globalThis, "fetch", priorFetch);
      else Reflect.deleteProperty(globalThis, "fetch");
      for (const [name, descriptor] of prior) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      dom.window.close();
    }
  };
}

test("the page shows résumé values to confirm and names what is missing", async () => {
  const page = await mount(async () => json({}));
  try {
    assert.equal(page.container.querySelector<HTMLInputElement>("input[name=email]")?.value, "alex@example.test");
    assert.equal(page.text("[data-status-for=email]").includes("From your résumé"), true);
    assert.equal(page.text("[data-missing]").includes("Phone number"), true);
    assert.equal(page.text("[data-summary]").includes("0 of"), true);
  } finally {
    await page.cleanup();
  }
});

test("saving sends every detail and shows what Fill will now use", async () => {
  const saved = buildApplicationDetailsView({
    contactInfo: null,
    rows: [{
      id: "r-phone", category: "CONTACT", question: "Phone number", normalizedQuestion: "phone number",
      answer: "+1 555 0100", sensitive: false, isActive: true, updatedAt: new Date("2026-11-10T10:00:00.000Z")
    }]
  });
  const page = await mount(async () => json({ details: saved, place: INITIAL_PLACE, workEligibility: INITIAL_WORK }));
  try {
    await page.type("input[name=phone]", "+1 555 0100");
    assert.equal(page.text("[data-status-for=phone]").includes("Not saved yet"), true);
    await page.click("button[data-action=save]");

    assert.equal(page.calls.length, 1);
    assert.equal(page.calls[0].input, "/api/application-details");
    assert.equal(page.calls[0].init?.method, "PUT");
    const body = JSON.parse(String(page.calls[0].init?.body)) as Record<string, unknown>;
    assert.equal(body.phone, "+1 555 0100");
    assert.equal(body.email, "alex@example.test");
    assert.equal(Object.keys(body).filter((key) => key !== "place" && key !== "workEligibility").length, 10);
    assert.equal(page.text("[data-save-status]").includes("Saved"), true);
    assert.equal(page.text("[data-status-for=phone]").includes("Fill uses this"), true);
  } finally {
    await page.cleanup();
  }
});

test("a rejected save keeps the typed values and says why", async () => {
  const page = await mount(async () => json({ error: "Enter a valid email address." }, 400));
  try {
    await page.type("input[name=email]", "not-an-email");
    await page.click("button[data-action=save]");
    assert.equal(page.text("[data-save-status]").includes("Enter a valid email address."), true);
    assert.equal(page.container.querySelector<HTMLInputElement>("input[name=email]")?.value, "not-an-email");
  } finally {
    await page.cleanup();
  }
});

// --- Where you live and work eligibility (the sign-up's answers, for accounts made before it) ---

test("the page has the two sections the on-form note links to, prefilled where the account already says", async () => {
  const page = await mount(async () => json({}));
  try {
    assert.equal(page.container.querySelector("section#location") !== null, true);
    assert.equal(page.container.querySelector("section#work-eligibility") !== null, true);
    assert.equal(page.container.querySelector<HTMLInputElement>("#location input[name=city]")?.value, "Dallas");
    assert.equal(page.container.querySelector<HTMLInputElement>("#location input[name=region]")?.value, "TX");
    assert.equal(page.container.querySelector<HTMLInputElement>("#location input[name=country]")?.value, "United States");
    assert.equal(page.text("[data-status-for=city]").includes("From your profile"), true);

    const work = page.text("#work-eligibility");
    assert.equal(work.includes("Are you legally authorized to work in the United States?"), true);
    assert.equal(work.includes("Will you now or in the future require visa sponsorship to work in the United States?"), true);
    // Blank until the applicant chooses.
    for (const question of ["authorized", "sponsorship"]) {
      for (const answer of ["Yes", "No"]) {
        assert.equal(page.checked(`input[name=${question}-united-states][value=${answer}]`), false, `${question} ${answer}`);
      }
    }
    assert.equal(page.text("[data-save-status]").includes("Fill types these into matching fields for you to review. Nothing is ever submitted for you."), true);
  } finally {
    await page.cleanup();
  }
});

test("saving sends where you live and only the work-eligibility answers chosen, then shows Fill uses them", async () => {
  const place = buildPlaceView({
    rows: [
      savedRow("v-city", SIGN_UP_VAULT_ENTRIES.city, "Plano"),
      savedRow("v-region", SIGN_UP_VAULT_ENTRIES.region, "TX"),
      savedRow("v-country", SIGN_UP_VAULT_ENTRIES.country, "United States")
    ],
    profileLocation: "",
    contactInfo: null
  });
  const workEligibility = buildWorkEligibilityView({
    rows: [savedRow("v-auth", workAuthorizationEntry("United States"), "Yes")],
    country: "United States"
  });
  const page = await mount(async () => json({ details: INITIAL, place, workEligibility }));
  try {
    await page.type("#location input[name=city]", "Plano");
    assert.equal(page.text("[data-status-for=city]").includes("Not saved yet"), true);
    await page.click("input[name=authorized-united-states][value=Yes]");
    assert.equal(page.checked("input[name=authorized-united-states][value=Yes]"), true);
    await page.click("button[data-action=save]");

    assert.equal(page.calls.length, 1);
    const body = JSON.parse(String(page.calls[0].init?.body)) as Record<string, unknown>;
    assert.deepEqual(body.place, { city: "Plano", region: "TX", country: "United States" });
    // The sponsorship question was left blank, so it is not sent.
    assert.deepEqual(body.workEligibility, [{ country: "United States", authorized: "Yes" }]);

    assert.equal(page.text("[data-status-for=city]").includes("Fill uses this"), true);
    assert.equal(page.text("[data-status-for=authorized-united-states]").includes("Fill uses this"), true);
    assert.equal(page.text("[data-status-for=sponsorship-united-states]").includes("Not answered"), true);
  } finally {
    await page.cleanup();
  }
});

test("another country can be added and answered, and a failed save keeps the choices", async () => {
  const page = await mount(async () => json({ error: "Try again." }, 500));
  try {
    assert.equal(page.container.querySelector("[data-work-country=Canada]") === null, true);
    await page.choose("select[name=add-country]", "Canada");
    assert.equal(page.text("[data-work-country=Canada]").includes("Are you legally authorized to work in Canada?"), true);
    await page.click("input[name=sponsorship-canada][value=No]");
    await page.click("button[data-action=save]");
    const body = JSON.parse(String(page.calls[0].init?.body)) as Record<string, unknown>;
    assert.deepEqual(body.workEligibility, [{ country: "Canada", sponsorship: "No" }]);
    assert.equal(page.text("[data-save-status]").includes("Try again."), true);
    assert.equal(page.checked("input[name=sponsorship-canada][value=No]"), true);
  } finally {
    await page.cleanup();
  }
});

test("a saved answer is shown as saved, and one Fill doesn't use says so", async () => {
  const workEligibility = buildWorkEligibilityView({
    rows: [
      savedRow("v-auth", workAuthorizationEntry("Canada"), "Yes"),
      { ...savedRow("v-sponsor", sponsorshipEntry("Canada"), "No"), sensitive: true }
    ],
    country: "United States"
  });
  const page = await mount(async () => json({}), { workEligibility });
  try {
    assert.equal(page.checked("input[name=authorized-canada][value=Yes]"), true);
    assert.equal(page.checked("input[name=sponsorship-canada][value=No]"), true);
    assert.equal(page.text("[data-status-for=authorized-canada]").includes("Fill uses this"), true);
    assert.equal(page.text("[data-status-for=sponsorship-canada]").includes("save to use it"), true);
  } finally {
    await page.cleanup();
  }
});

// 2026-12-04, the owner's Figma Apply: the work-authorization question listed Yes, No and the
// sponsorship question No, Yes, so a click on the first option of each saved "requires
// sponsorship: Yes". Both now read Yes, No.
test("both work-eligibility questions list Yes, then No", async () => {
  const page = await mount(async () => json({}));
  try {
    const options = (name: string) => Array.from(
      page.container.querySelectorAll<HTMLInputElement>(`input[name=${name}]`),
      (input) => input.value
    );
    assert.deepEqual(options("authorized-united-states"), ["Yes", "No"]);
    assert.deepEqual(options("sponsorship-united-states"), ["Yes", "No"]);
  } finally {
    await page.cleanup();
  }
});

test("after a save, one line under the two questions says what was saved, in words", async () => {
  const saved = buildWorkEligibilityView({
    rows: [
      savedRow("v-auth", workAuthorizationEntry("United States"), "Yes"),
      savedRow("v-sponsor", sponsorshipEntry("United States"), "Yes")
    ],
    country: "United States"
  });
  const page = await mount(async () => json({ details: INITIAL, place: INITIAL_PLACE, workEligibility: saved }));
  try {
    // Nothing is saved yet, so nothing is summarized.
    assert.equal(page.container.querySelector("[data-work-summary]") === null, true);
    await page.click("input[name=authorized-united-states][value=Yes]");
    await page.click("input[name=sponsorship-united-states][value=Yes]");
    // A choice not saved yet is not summarized either.
    assert.equal(page.container.querySelector("[data-work-summary]") === null, true);
    await page.click("button[data-action=save]");
    assert.equal(
      page.text("[data-work-country='United States'] [data-work-summary]"),
      "You said: authorized to work in the United States — Yes; need sponsorship — Yes."
    );
  } finally {
    await page.cleanup();
  }
});

test("the summary names only what is saved, and never a choice not yet saved", async () => {
  const workEligibility = buildWorkEligibilityView({
    rows: [
      savedRow("v-auth", workAuthorizationEntry("Canada"), "No"),
      savedRow("v-sponsor-uk", sponsorshipEntry("United Kingdom"), "No")
    ],
    country: "United States"
  });
  const page = await mount(async () => json({}), { workEligibility });
  try {
    assert.equal(page.text("[data-work-country=Canada] [data-work-summary]"), "You said: authorized to work in Canada — No.");
    assert.equal(
      page.text("[data-work-country='United Kingdom'] [data-work-summary]"),
      "You said: need sponsorship to work in the United Kingdom — No."
    );
    // Changing a choice before saving leaves the summary on what is saved.
    await page.click("input[name=authorized-canada][value=Yes]");
    assert.equal(page.text("[data-work-country=Canada] [data-work-summary]"), "You said: authorized to work in Canada — No.");
  } finally {
    await page.cleanup();
  }
});
