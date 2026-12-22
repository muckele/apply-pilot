/**
 * The facts on /privacy and /terms that only the owner can give. Replace each [BRACKETED] value
 * with the real one; whatever is still in brackets shows as is and is listed by unfilledLegalDetails.
 */
export const LEGAL_DETAILS = {
  legalName: "Uckele Group, LLC, doing business as Built and Kept",
  contactEmail: "mathew@builtandkept.com",
  effectiveDate: "[TESTER LAUNCH DAY IN EARLY JANUARY, NOT SET YET]",
  // The longest we take to finish a deletion request.
  deletionDeadline: "45 days",
  // How long Vercel and Neon keep backups and logs after something is deleted.
  backupRetention: "30 days",
  minimumAge: "18",
  governingLaw: "the State of California"
};

export function unfilledLegalDetails(details: typeof LEGAL_DETAILS = LEGAL_DETAILS): string[] {
  return Object.entries(details).filter(([, value]) => value.startsWith("[")).map(([key]) => key);
}
