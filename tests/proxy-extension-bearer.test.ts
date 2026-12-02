import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import { proxy } from "@/proxy";

const RUN = "clz8w7m9a0002qwer1234tyui";
const ANSWER = "clz8w7m9a0003qwer1234tyui";

function bearer(path: string, token = "jmc_abc") {
  return new NextRequest(`https://app.example.com${path}`, { headers: { authorization: `Bearer ${token}` } });
}

function passedThrough(response: Response) {
  return response.status === 200 && response.headers.get("x-middleware-next") === "1";
}

test("proxy lets a Bearer jmc_ request through only on the extension's own routes", () => {
  for (const path of [
    "/api/browser-capture",
    "/api/browser-capture/answers",
    "/api/browser-extension/session",
    "/api/browser-extension/applies",
    `/api/browser-extension/runs/${RUN}/writer-bindings`,
    `/api/application-runs/${RUN}`,
    `/api/application-runs/${RUN}/form-inspection`,
    `/api/application-runs/${RUN}/answer-packet`,
    `/api/application-runs/${RUN}/fill-attempt`,
    // QA-2c: the approved document for one acquired file field.
    `/api/application-runs/${RUN}/fill-attempt/documents/${"a".repeat(64)}?attempt=6f1c1a52-0000-4000-8000-0000000000bb`,
    `/api/application-runs/${RUN}/complete-by-user`
  ]) {
    assert.ok(passedThrough(proxy(bearer(path))), path);
  }
});

test("proxy still refuses a Bearer request anywhere else, and any non-jmc bearer", () => {
  for (const path of [
    "/api/jobs",
    "/api/profile",
    "/api/application-runs",
    `/api/application-runs/${RUN}/prepare`,
    // Acknowledging the plan's human-review reasons stays with the signed-in session.
    `/api/application-runs/${RUN}/resolve-review`,
    // QA-5: an extension Fill needs no per-answer OK, so approving answers is the session's alone.
    `/api/application-runs/${RUN}/answers/${ANSWER}/review`,
    `/api/application-runs/${RUN}/cancel`,
    `/api/application-runs/${RUN}/execution-token`,
    `/api/application-runs/${RUN}/companion-sign-in-code`,
    "/api/browser-capture/tokens",
    `/api/application-runs/${RUN}/fill-attempt/extra`,
    `/api/application-runs/${RUN}/fill-attempt/documents`,
    `/api/application-runs/${RUN}/fill-attempt/documents/${"A".repeat(64)}`,
    `/api/application-runs/${RUN}/fill-attempt/documents/${"a".repeat(64)}/extra`,
    "/jobs"
  ]) {
    const response = proxy(bearer(path));
    assert.ok(!passedThrough(response), path);
  }
  assert.ok(!passedThrough(proxy(bearer(`/api/application-runs/${RUN}/fill-attempt`, "aet_abc"))));
});
