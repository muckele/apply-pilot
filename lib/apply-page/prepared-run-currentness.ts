import type { AttachedDocument } from "@/lib/apply-page/attached-documents";

/**
 * What a prepared run captured at Prepare (the résumé and cover letter versions, their text hashes
 * and the form's host), with the hashes of those versions' text now (null when a version is gone)
 * and the host the job's own link leads to now (null when it can't be read).
 */
export type PreparedRunDocuments = {
  state: string;
  resumeVersionId: string | null;
  resumeContentHash: string | null;
  coverLetterVersionId: string | null;
  coverLetterContentHash: string | null;
  currentResumeHash: string | null;
  currentCoverLetterHash: string | null;
  applyHost: string | null;
  jobApplyHost: string | null;
};

/** Prepared and waiting for Apply: the only states Prepare again replaces (Fill hasn't started). */
export function isPreparedAndUnfilled(state: string | null | undefined): boolean {
  return state === "READY" || state === "REVIEW_REQUIRED";
}

/**
 * Whether a prepared run no longer matches the job and the documents attached now: the job's link
 * leads to another site, another version was attached, a captured one was edited or removed, or it
 * stopped being ready (its evidence moved on). Fill refuses such a run (FILL_STALE, or the wrong
 * page) or would fill the old documents, so the Apply page offers Prepare again instead of Apply. The server's Fill checks stay the authority.
 */
export function preparedRunOutOfDate(
  run: PreparedRunDocuments | null,
  attached: { resumeVersionId: string | null; coverLetterVersionId: string | null },
  documents: { resume: AttachedDocument; cover: AttachedDocument }
): boolean {
  if (!run || !isPreparedAndUnfilled(run.state)) return false;
  if (run.jobApplyHost !== null && run.applyHost !== run.jobApplyHost) return true;
  if (run.resumeVersionId !== attached.resumeVersionId || run.coverLetterVersionId !== attached.coverLetterVersionId) return true;
  if (run.resumeVersionId !== null && (documents.resume !== "ready" || run.currentResumeHash !== run.resumeContentHash)) return true;
  if (run.coverLetterVersionId !== null && (documents.cover !== "ready" || run.currentCoverLetterHash !== run.coverLetterContentHash)) return true;
  return false;
}
