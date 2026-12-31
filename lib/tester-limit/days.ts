import { METRICS_TIME_ZONE, formatLocalDate, localDateOf, localMidnight, type LocalDate } from "@/lib/metrics/weeks";

/**
 * Pacific calendar days for the tester deadline and nudges (pure). Days are counted in the owner's
 * zone, METRICS_TIME_ZONE (lib/metrics/weeks.ts), the same one the measurement page uses, so a
 * day starts and ends at Pacific midnight whatever the server's clock zone is.
 *
 * A "day number" is the count of whole days from 1970-01-01 to that Pacific date, so two dates
 * subtract to the number of calendar days between them, across clock changes too.
 */

const dayMs = 86_400_000;

function dayNumberOfLocalDate(date: LocalDate) {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / dayMs);
}

function localDateOfDayNumber(dayNumber: number): LocalDate {
  const date = new Date(dayNumber * dayMs);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The Pacific day number an instant falls on. */
export function pacificDayNumber(instant: Date, timeZone = METRICS_TIME_ZONE) {
  return dayNumberOfLocalDate(localDateOf(instant, timeZone));
}

/** A day number as a Pacific date, YYYY-MM-DD. */
export function formatPacificDay(dayNumber: number) {
  return formatLocalDate(localDateOfDayNumber(dayNumber));
}

/** The Pacific date an instant falls on, YYYY-MM-DD. */
export function pacificDate(instant: Date, timeZone = METRICS_TIME_ZONE) {
  return formatPacificDay(pacificDayNumber(instant, timeZone));
}

/** A YYYY-MM-DD date as a day number, or null when it isn't one. */
export function parsePacificDay(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const dayNumber = dayNumberOfLocalDate(date);
  return formatPacificDay(dayNumber) === value ? dayNumber : null;
}

/** The instant a Pacific day starts (local midnight). */
export function startOfPacificDay(dayNumber: number, timeZone = METRICS_TIME_ZONE) {
  return localMidnight(localDateOfDayNumber(dayNumber), timeZone);
}
