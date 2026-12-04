import { namedCountry } from "@/lib/application-runs/saved-answer-jurisdiction";

// Greenhouse's phone fieldset (the owner's Figma form, 2026-12-03) holds a Country dropdown beside
// the phone box. Fill never picks that Country: Greenhouse moves the cursor into the phone box when
// one is chosen. Its phone widget (intl-tel-input) sets the Country itself from a number typed in
// international form, so a phone beside such a dropdown is typed as "+<dial code> <digits>": the
// saved Country's dial code, then the saved number's own digits. Only when the saved number has no
// country code yet and the dial code is known; the digits are never changed. Otherwise null, and the
// number is typed exactly as saved.
const DIAL_CODES: Readonly<Record<string, string>> = {
  US: "1",
  CA: "1",
  GB: "44",
  IE: "353",
  AU: "61",
  NZ: "64",
  IN: "91",
  DE: "49",
  FR: "33",
  ES: "34",
  NL: "31",
  MX: "52",
  BR: "55",
  SG: "65"
};

export function internationalPhone(savedPhone: string, savedCountry: string | null): string | null {
  if (savedCountry === null) return null;
  const country = namedCountry(savedCountry);
  const dialCode = country === null ? undefined : DIAL_CODES[country];
  if (dialCode === undefined) return null;
  const phone = savedPhone.trim();
  // Digits, spaces and phone punctuation only: no "+", no extension, nothing else.
  if (!/^[0-9 ()./-]+$/u.test(phone)) return null;
  const digits = phone.replace(/[^0-9]/gu, "");
  const national = dialCode === "1"
    // North America: ten digits whose area code starts 2-9 (a leading 1 is the country code).
    ? /^[2-9][0-9]{9}$/u.test(digits)
    // Elsewhere: no trunk 0 to drop, and not the country code written without its "+".
    : digits.length >= 6 && digits.length <= 12 && !digits.startsWith("0") && !digits.startsWith(dialCode);
  return national ? `+${dialCode} ${digits}` : null;
}
