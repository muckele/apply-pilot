import assert from "node:assert/strict";
import { test } from "node:test";

import { LocalAiUnavailableError } from "@/lib/ai/client";
import { scoreJobMatch } from "@/lib/ai/job-match";
import { evaluatePreparationGates } from "@/lib/application-runs/preparation";

test("main's unscored local match cannot unlock Human-Submit preparation", async () => {
  const priorMockMode = process.env.OPENAI_MOCK_MODE;
  const priorAiMockMode = process.env.AI_MOCK_MODE;
  process.env.OPENAI_MOCK_MODE = "true";
  process.env.AI_MOCK_MODE = "true";
  // The local fallback produces no score at all, so there is no fit to pass the gate.
  const fitScore: number | null = null;
  try {
    await assert.rejects(
      scoreJobMatch({
        job: {
          title: "Synthetic Engineer",
          company: "Synthetic Employer",
          description: "Local synthetic role for preparation-gate verification."
        }
      }),
      LocalAiUnavailableError
    );
  } finally {
    if (priorMockMode === undefined) delete process.env.OPENAI_MOCK_MODE;
    else process.env.OPENAI_MOCK_MODE = priorMockMode;
    if (priorAiMockMode === undefined) delete process.env.AI_MOCK_MODE;
    else process.env.AI_MOCK_MODE = priorAiMockMode;
  }

  const gates = {
    hostBlocked: false,
    fitScore,
    resumeSelectable: true,
    coverLetterRequired: false,
    coverLetterSelectable: false
  };
  assert.equal(evaluatePreparationGates(gates), "fit_below_threshold");
});
