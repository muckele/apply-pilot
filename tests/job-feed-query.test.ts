import assert from "node:assert/strict";
import test from "node:test";

import type { Prisma } from "@prisma/client";

import {
  canQuickApply,
  feedHref,
  feedNeedsCandidateWindow,
  feedOrderBy,
  feedWhere,
  isSavedForLater,
  matchesTargetSearch,
  parseFeedFilters,
  sortFeedItems
} from "@/lib/jobs/feed-query";

test("filters parse from the URL and ignore values the feed does not offer", () => {
  assert.deepEqual(parseFeedFilters({}), {
    q: "", location: "", workStyle: "", salary: false, seniority: "", postedWithin: 0, sort: "relevant",
    source: "", status: "", company: "", roleType: "", minFitScore: 0, fillable: false, job: ""
  });
  const parsed = parseFeedFilters({
    q: " operations ", location: "Seattle", workStyle: "Remote", salary: "listed", seniority: "Director",
    datePosted: "7", sort: "newest", source: "GREENHOUSE", status: "ACTIVE", minFitScore: "60", job: "job-9"
  });
  assert.equal(parsed.q, "operations");
  assert.equal(parsed.salary, true);
  assert.equal(parsed.postedWithin, 7);
  assert.equal(parsed.sort, "newest");
  assert.equal(parsed.minFitScore, 60);
  assert.equal(parsed.job, "job-9");
  const rejected = parseFeedFilters({ workStyle: "Moon", seniority: "Wizard", datePosted: "-3", sort: "random", source: "LINKEDIN", minFitScore: "500" });
  assert.equal(rejected.workStyle, "");
  assert.equal(rejected.seniority, "");
  assert.equal(rejected.postedWithin, 0);
  assert.equal(rejected.sort, "relevant");
  assert.equal(rejected.source, "");
  assert.equal(rejected.minFitScore, 0);
});

test("chip links toggle one filter, keep the others, and drop the selected job", () => {
  const filters = parseFeedFilters({ q: "operations", workStyle: "Remote", job: "job-1" });
  assert.equal(feedHref(filters, { workStyle: "" }), "/jobs?q=operations");
  assert.equal(feedHref(filters, { salary: true }), "/jobs?q=operations&workStyle=Remote&salary=listed");
  assert.equal(feedHref(filters, { sort: "relevant" }), "/jobs?q=operations&workStyle=Remote");
  assert.equal(feedHref(filters, { postedWithin: 3 }), "/jobs?q=operations&workStyle=Remote&datePosted=3");
});

test("selecting a job keeps every filter", () => {
  const filters = parseFeedFilters({ q: "operations", sort: "salary" });
  assert.equal(feedHref(filters, { job: "job-2" }, { keepJob: true }), "/jobs?q=operations&sort=salary&job=job-2");
});

test("the where clause stays scoped to the user and covers the new filters", () => {
  const where = feedWhere("user-1", parseFeedFilters({ location: "Seattle", salary: "listed", seniority: "Senior", datePosted: "3", workStyle: "Remote" }), new Date("2026-11-05T00:00:00.000Z"));
  assert.equal(where.userId, "user-1");
  const text = JSON.stringify(where);
  assert.match(text, /"location":\{"contains":"Seattle","mode":"insensitive"\}/u);
  assert.match(text, /"salaryMin":\{"not":null\}/u);
  assert.match(text, /"seniorityLevel":\{"contains":"Senior","mode":"insensitive"\}/u);
  assert.match(text, /"datePosted":\{"gte":"2026-11-02T00:00:00.000Z"\}/u);
  assert.match(text, /"remoteStatus":\{"contains":"Remote","mode":"insensitive"\}/u);
});

test("most relevant puts Apply Pilot's estimates first, then newer jobs", () => {
  const items = [
    { id: "a", score: null, posted: new Date("2026-11-04"), salaryTop: null },
    { id: "b", score: 54, posted: new Date("2026-10-01"), salaryTop: 125_000 },
    { id: "c", score: 81, posted: new Date("2026-10-30"), salaryTop: 180_000 },
    { id: "d", score: null, posted: new Date("2026-11-05"), salaryTop: 155_000 }
  ];
  assert.deepEqual(sortFeedItems(items, "relevant").map((item) => item.id), ["c", "b", "d", "a"]);
  assert.deepEqual(sortFeedItems(items, "newest").map((item) => item.id), ["d", "a", "c", "b"]);
  assert.deepEqual(sortFeedItems(items, "salary").map((item) => item.id), ["c", "d", "b", "a"]);
});

test("most relevant ranks current estimates, then saved jobs, then target-search titles, then newest", () => {
  const items = [
    { id: "newest", score: null, posted: new Date("2026-12-09"), salaryTop: null },
    { id: "target", score: null, posted: new Date("2026-11-20"), salaryTop: null, targetSearch: true },
    { id: "saved-old", score: null, posted: new Date("2026-08-01"), salaryTop: null, saved: true },
    { id: "scored-low", score: 54, posted: new Date("2026-08-02"), salaryTop: null },
    { id: "scored-high", score: 88, posted: new Date("2026-07-01"), salaryTop: null },
    { id: "saved-new", score: null, posted: new Date("2026-11-30"), salaryTop: null, saved: true, targetSearch: true },
    { id: "target-old", score: null, posted: new Date("2026-09-01"), salaryTop: null, targetSearch: true }
  ];
  assert.deepEqual(
    sortFeedItems(items, "relevant").map((item) => item.id),
    ["scored-high", "scored-low", "saved-new", "saved-old", "target", "target-old", "newest"]
  );
  // Newest and salary ignore saved and target flags.
  assert.deepEqual(sortFeedItems(items, "newest").map((item) => item.id)[0], "newest");
});

test("a title matches a target search when it has every word of the search, in any order or case", () => {
  const searches = ["Technical Support Engineer", "customer success manager", "  ", "Solutions Engineer"];
  assert.equal(matchesTargetSearch("Technical Support Engineer II", searches), true);
  assert.equal(matchesTargetSearch("Manager, Customer Success (Remote)", searches), true);
  assert.equal(matchesTargetSearch("Associate Solutions Engineer (West)", searches), true);
  assert.equal(matchesTargetSearch("Senior Software Engineer", searches), false);
  assert.equal(matchesTargetSearch("Support Engineer", searches), false);
  assert.equal(matchesTargetSearch("Customer Success Associate", searches), false);
  assert.equal(matchesTargetSearch("Anything at all", []), false);
  assert.equal(matchesTargetSearch("Anything at all", ["", "   "]), false);
});

test("only jobs still waiting in the tracker count as saved; applied and closed ones do not", () => {
  assert.equal(isSavedForLater("SAVED"), true);
  assert.equal(isSavedForLater("INTERESTED"), true);
  for (const status of ["APPLIED", "RECRUITER_SCREEN", "OFFER", "REJECTED", "GHOSTED", "ARCHIVED"]) {
    assert.equal(isSavedForLater(status), false, status);
  }
  assert.equal(isSavedForLater(null), false);
  assert.equal(isSavedForLater(undefined), false);
});

test("most relevant no longer orders by the saved fit column, which can be out of date", () => {
  const relevant = JSON.stringify(feedOrderBy("relevant"));
  assert.doesNotMatch(relevant, /overallFitScore/u);
  // Saved jobs and jobs with a stored analysis (every currently scored job has one) enter the candidate window first.
  assert.deepEqual(feedOrderBy("relevant").slice(0, 2), [{ applications: { _count: "desc" } }, { aiAnalyses: { _count: "desc" } }]);
  assert.match(JSON.stringify(feedOrderBy("newest")), /^\[\{"datePosted"/u);
});

test("most relevant and the minimum fit filter rank a wide candidate window; newest and salary sort in the database", () => {
  assert.equal(feedNeedsCandidateWindow(parseFeedFilters({})), true);
  assert.equal(feedNeedsCandidateWindow(parseFeedFilters({ sort: "newest" })), false);
  assert.equal(feedNeedsCandidateWindow(parseFeedFilters({ sort: "salary" })), false);
  assert.equal(feedNeedsCandidateWindow(parseFeedFilters({ sort: "newest", minFitScore: "70" })), true);
});

// Synthetic links only. "Run target" is what run creation opens: applyUrl, else sourceUrl.
const QUICK_APPLY_CASES: Array<[string, { applyUrl: string | null; sourceUrl: string }, boolean]> = [
  ["Greenhouse board", { applyUrl: "https://boards.greenhouse.io/examplecorp/jobs/1001", sourceUrl: "https://boards.greenhouse.io/examplecorp/jobs/1001" }, true],
  ["Greenhouse job board", { applyUrl: null, sourceUrl: "https://job-boards.greenhouse.io/examplecorp/jobs/1002" }, true],
  ["Lever", { applyUrl: "https://jobs.lever.co/examplecorp/0000-aaaa/apply", sourceUrl: "https://jobs.lever.co/examplecorp/0000-aaaa" }, true],
  ["Lever EU", { applyUrl: null, sourceUrl: "https://jobs.eu.lever.co/examplecorp/0000-bbbb" }, true],
  ["Ashby", { applyUrl: "https://jobs.ashbyhq.com/examplecorp/0000-cccc/application", sourceUrl: "https://jobs.ashbyhq.com/examplecorp/0000-cccc" }, true],
  ["upper-case Lever link", { applyUrl: "HTTPS://JOBS.LEVER.CO/examplecorp/0000-dddd", sourceUrl: "https://example.com/x" }, true],
  ["LinkedIn", { applyUrl: "https://www.linkedin.com/jobs/view/1234567890", sourceUrl: "https://www.linkedin.com/jobs/view/1234567890" }, false],
  ["company careers site", { applyUrl: "https://careers.example.com/jobs/42", sourceUrl: "https://careers.example.com/jobs/42" }, false],
  ["aggregator link over a Greenhouse source", { applyUrl: "https://aggregator.example.net/apply/42", sourceUrl: "https://boards.greenhouse.io/examplecorp/jobs/1003" }, false],
  ["plain http", { applyUrl: "http://boards.greenhouse.io/examplecorp/jobs/1004", sourceUrl: "http://boards.greenhouse.io/examplecorp/jobs/1004" }, false],
  ["IPv4 literal", { applyUrl: "https://203.0.113.7/examplecorp/jobs/1", sourceUrl: "https://203.0.113.7/examplecorp/jobs/1" }, false],
  ["IPv6 literal", { applyUrl: "https://[2001:db8::1]/examplecorp/jobs/1", sourceUrl: "https://[2001:db8::1]/examplecorp/jobs/1" }, false],
  ["look-alike suffix", { applyUrl: "https://jobs.lever.co.example.net/examplecorp/1", sourceUrl: "https://jobs.lever.co.example.net/examplecorp/1" }, false],
  ["look-alike board", { applyUrl: "https://boards.greenhouse.io.example.net/examplecorp/jobs/1", sourceUrl: "https://example.com/x" }, false],
  ["look-alike prefix", { applyUrl: "https://notjobs.ashbyhq.com/examplecorp/1", sourceUrl: "https://example.com/x" }, false],
  ["other Greenhouse host", { applyUrl: "https://api.greenhouse.io/v1/boards/examplecorp/jobs/1", sourceUrl: "https://example.com/x" }, false],
  ["credentials hiding another host", { applyUrl: "https://jobs.lever.co@example.net/examplecorp/1", sourceUrl: "https://example.com/x" }, false],
  ["credentials on a supported host", { applyUrl: "https://user:secret@jobs.lever.co/examplecorp/1", sourceUrl: "https://example.com/x" }, false],
  ["not a link", { applyUrl: "javascript:alert(1)", sourceUrl: "https://boards.greenhouse.io/examplecorp/jobs/1005" }, false]
];

test("Quick Apply can fill a job only when its run target is a supported job board's HTTPS page", () => {
  for (const [name, job, expected] of QUICK_APPLY_CASES) {
    assert.equal(canQuickApply(job), expected, name);
  }
});

// Enough of Prisma's where semantics (OR/AND, null, case-insensitive startsWith/contains) to run
// the feed's Quick Apply clause against the cases above.
function matches(where: Prisma.JobPostingWhereInput, row: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Prisma.JobPostingWhereInput[]).some((part) => matches(part, row));
    if (key === "AND") return (condition as Prisma.JobPostingWhereInput[]).every((part) => matches(part, row));
    const value = row[key];
    if (condition === null) return value === null;
    if (typeof condition !== "object") return value === condition;
    const { startsWith, mode } = condition as { startsWith?: string; mode?: string };
    assert.ok(startsWith !== undefined && mode === "insensitive", `unexpected condition on ${key}`);
    return typeof value === "string" && value.toLowerCase().startsWith(startsWith.toLowerCase());
  });
}

test("the Quick Apply filter keeps exactly the jobs the card marks", () => {
  const where = feedWhere("user-1", parseFeedFilters({ fillable: "1" }));
  assert.equal(where.userId, "user-1");
  const clause = { AND: where.AND } as Prisma.JobPostingWhereInput;
  for (const [name, job, expected] of QUICK_APPLY_CASES) {
    assert.equal(matches(clause, job), expected, name);
  }
});

test("the Quick Apply filter reads fillable=1, survives every link and combines with a minimum fit", () => {
  assert.equal(parseFeedFilters({ fillable: "1" }).fillable, true);
  for (const value of ["0", "true", "yes", ""]) assert.equal(parseFeedFilters({ fillable: value }).fillable, false, value);
  const filters = parseFeedFilters({ fillable: "1", minFitScore: "60", q: "operations" });
  const href = feedHref(filters);
  assert.equal(href, "/jobs?q=operations&minFitScore=60&fillable=1");
  assert.deepEqual(parseFeedFilters(Object.fromEntries(new URLSearchParams(href.split("?")[1]))), filters);
  assert.equal(feedHref(filters, { fillable: false }), "/jobs?q=operations&minFitScore=60");
  assert.equal(feedHref(parseFeedFilters({ q: "operations" }), { fillable: true }), "/jobs?q=operations&fillable=1");
  assert.equal(feedHref(filters, { job: "job-3" }, { keepJob: true }), "/jobs?q=operations&minFitScore=60&fillable=1&job=job-3");
  const where = feedWhere("user-1", parseFeedFilters({ fillable: "1", location: "Seattle" }));
  const text = JSON.stringify(where);
  assert.match(text, /"location":\{"contains":"Seattle","mode":"insensitive"\}/u);
  assert.match(text, /"startsWith":"https:\/\/jobs\.lever\.co\/","mode":"insensitive"/u);
  assert.doesNotMatch(JSON.stringify(feedWhere("user-1", parseFeedFilters({}))), /startsWith/u);
});
