// The question families an extension Fill fills from the user's own saved answers without asking
// for their OK on each one (QA-5, D039 decision 2): their confirmed application details (D034) and
// the sign-up's saved answers (QA-1, decision 1). All of them are read from the Answer Vault, which
// only the user writes, and none is ever written by or sent to AI. Any other proposal waits for
// the user's own OK. Shared by the server (fill-attempt.ts) and the side panel, so the two agree.
export const SAVED_ANSWER_FILL_CLASSIFICATIONS: ReadonlySet<string> = new Set([
  "CONTACT",
  "PROFESSIONAL_LINK",
  "AVAILABILITY",
  "RELOCATION",
  "WORK_AUTHORIZATION",
  "SPONSORSHIP",
  "COMPENSATION",
  "DEMOGRAPHIC",
  "DISABILITY",
  "VETERAN"
]);
