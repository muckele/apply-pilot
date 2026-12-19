/**
 * The facts on /privacy and /terms that only the owner can give. Replace each [BRACKETED] value
 * with the real one; whatever is still in brackets shows as is and is listed by unfilledLegalDetails.
 */
export const LEGAL_DETAILS = {
  legalName: "[LEGAL NAME OF THE PERSON OR COMPANY THAT RUNS APPLY PILOT]",
  contactEmail: "[CONTACT EMAIL]",
  effectiveDate: "[EFFECTIVE DATE]",
  // How long Vercel and Neon keep backups and logs after something is deleted.
  backupRetention: "[BACKUP AND LOG RETENTION PERIOD]",
  minimumAge: "[MINIMUM AGE]",
  governingLaw: "[STATE OR COUNTRY WHOSE LAW APPLIES]"
};

export function unfilledLegalDetails(details: typeof LEGAL_DETAILS = LEGAL_DETAILS): string[] {
  return Object.entries(details).filter(([, value]) => value.startsWith("[")).map(([key]) => key);
}
