import { namedCountry } from "@/lib/application-runs/saved-answer-jurisdiction";

// Greenhouse's phone fieldset (the owner's Figma form, 2026-12-03) holds a Country dropdown beside
// the phone box. Fill never picks that Country: Greenhouse moves the cursor into the phone box when
// one is chosen. Its phone widget (intl-tel-input) sets the Country itself from a number typed in
// international form, so a phone beside such a dropdown is typed as "+1 <digits>": the saved
// Country's dial code, then the saved number's own digits. The digits are never changed; otherwise
// null, and the number is typed exactly as saved.
//
// Only for the United States and Canada (the focused review's fix check). There a national number
// has one fixed shape: ten digits whose area code and exchange start 2-9, so a leading 1 or any
// other country's code can't pass for one. Elsewhere a national number can't be told from one
// that already carries another country's code ("81 3 1234 5678" saved with Germany), so the number
// is typed as saved and the Country stays the applicant's.
const NORTH_AMERICA = new Set(["US", "CA"]);
const NORTH_AMERICAN_NUMBER = /^[2-9][0-9]{2}[2-9][0-9]{6}$/u;

export function internationalPhone(savedPhone: string, savedCountry: string | null): string | null {
  if (savedCountry === null) return null;
  const country = namedCountry(savedCountry);
  if (country === null || !NORTH_AMERICA.has(country)) return null;
  const phone = savedPhone.trim();
  // Digits, spaces and phone punctuation only: no "+", no extension, no second number.
  if (!/^[0-9 ().-]+$/u.test(phone)) return null;
  const digits = phone.replace(/[^0-9]/gu, "");
  return NORTH_AMERICAN_NUMBER.test(digits) ? `+1 ${digits}` : null;
}
