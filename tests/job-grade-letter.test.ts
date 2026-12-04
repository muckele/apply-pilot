import assert from "node:assert/strict";
import test from "node:test";
import { gradeLetter, GRADE_EXPLANATION, GRADE_MINIMUM } from "@/lib/jobs/grade";

test("each grade's lowest fit is the boundary gradeLetter uses (D036 item 4)", () => {
  assert.deepEqual(GRADE_MINIMUM, { A: 85, B: 70, C: 55 });
  for (const [letter, minimum] of Object.entries(GRADE_MINIMUM)) {
    assert.equal(gradeLetter(minimum), letter, letter);
    assert.notEqual(gradeLetter(minimum - 1), letter, letter);
  }
});

test("grade letter boundaries", () => {
  const cases: Array<[number | null | undefined, string | null]> = [
    [84, "B"], [85, "A"], [69, "C"], [70, "B"], [54, "D"], [55, "C"],
    [0, "D"], [100, "A"], [101, null], [-1, null], [85.5, null],
    [Number.NaN, null], [null, null], [undefined, null],
  ];
  for (const [score, expected] of cases) {
    assert.equal(gradeLetter(score), expected, String(score));
  }
});

test("grade explanation copy", () => {
  assert.equal(GRADE_EXPLANATION, "Apply Pilot's grade of how well your résumé fits this job. Not the employer's.");
});
