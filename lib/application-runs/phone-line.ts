import { namedCountry } from "@/lib/application-runs/saved-answer-jurisdiction";

// Greenhouse's phone fieldset (the owner's Figma form, 2026-12-03) holds a Country dropdown beside
// the phone box. Fill never picks that Country: Greenhouse moves the cursor into the phone box when
// one is chosen. Its phone widget (intl-tel-input) sets the Country itself from a number typed in
// international form, so a phone beside such a dropdown is typed as "+<dial code> <digits>": the
// saved Country's dial code, then the saved number's own digits. Only when the saved number has no
// country code yet, Fill knows the Country's code, and the digits have that country's national
// shape; the digits are never changed. Otherwise null, and the number is typed exactly as saved.
//
// Each country's national number, without a trunk 0 (focused review 3: a number that can't be the
// saved country's is left as saved, never given that country's code).
const NATIONAL_NUMBERS: Readonly<Record<string, Readonly<{ dialCode: string; national: RegExp }>>> = {
  // North America: area code and exchange both start 2-9 (a leading 1 is the country code).
  US: { dialCode: "1", national: /^[2-9][0-9]{2}[2-9][0-9]{6}$/u },
  CA: { dialCode: "1", national: /^[2-9][0-9]{2}[2-9][0-9]{6}$/u },
  GB: { dialCode: "44", national: /^[1-9][0-9]{8,9}$/u },
  IE: { dialCode: "353", national: /^[1-9][0-9]{6,8}$/u },
  AU: { dialCode: "61", national: /^[2-478][0-9]{8}$/u },
  NZ: { dialCode: "64", national: /^[2-9][0-9]{7,9}$/u },
  IN: { dialCode: "91", national: /^[6-9][0-9]{9}$/u },
  DE: { dialCode: "49", national: /^[1-9][0-9]{5,10}$/u },
  FR: { dialCode: "33", national: /^[1-9][0-9]{8}$/u },
  ES: { dialCode: "34", national: /^[6-9][0-9]{8}$/u },
  NL: { dialCode: "31", national: /^[1-9][0-9]{8}$/u },
  MX: { dialCode: "52", national: /^[1-9][0-9]{9}$/u },
  BR: { dialCode: "55", national: /^[1-9][0-9]{9,10}$/u },
  SG: { dialCode: "65", national: /^[3689][0-9]{7}$/u }
};
const DIAL_CODES = [...new Set(Object.values(NATIONAL_NUMBERS).map(({ dialCode }) => dialCode))];

export function internationalPhone(savedPhone: string, savedCountry: string | null): string | null {
  if (savedCountry === null) return null;
  const country = namedCountry(savedCountry);
  const rule = country === null ? undefined : NATIONAL_NUMBERS[country];
  if (rule === undefined) return null;
  const phone = savedPhone.trim();
  // Digits, spaces and phone punctuation only: no "+", no extension, no second number.
  if (!/^[0-9 ().-]+$/u.test(phone)) return null;
  const digits = phone.replace(/[^0-9]/gu, "");
  if (!rule.national.test(digits)) return null;
  // Outside North America, digits that start with a country code Fill knows may already carry one
  // ("44 7700 900123" saved with Germany): left as saved.
  if (rule.dialCode !== "1" && DIAL_CODES.some((code) => digits.startsWith(code))) return null;
  return `+${rule.dialCode} ${digits}`;
}
