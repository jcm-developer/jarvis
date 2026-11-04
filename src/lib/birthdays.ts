/**
 * @fileoverview Birthdays as a month and a day, with the year optional.
 *
 * A birthday is not a date: "el 12 de marzo" is said without a year far more often than
 * with one, and a `date` column would force the model to invent one. So it is stored as
 * month and day, plus the year only when he said it (that is what turns "es su cumpleaños"
 * into "cumple 40"). The one calendar trap is 29 February, which has to show up somewhere
 * in common years: here, on the 28th.
 */

/** A birthday as stored: month 1-12, day 1-31, and the birth year when known. */
export interface Birthday {
  month: number;
  day: number;
  year: number | null;
}

/**
 * Reads a birthday sent as `YYYY-MM-DD` or `MM-DD`.
 *
 * The day is checked against the month (no 31 April). With a year, the date has to exist
 * that year; without one, 29 February is accepted, since it exists in some year.
 *
 * @param raw - The value the model sent.
 * @return The birthday, or null when it is not a valid one.
 */
export function parseBirthday(raw: string): Birthday | null {
  const match = raw.trim().match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = match[1] ? Number(match[1]) : null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  // Without a year, judge against a leap year, so 02-29 is allowed.
  if (day > daysInMonth(year ?? 2000, month)) return null;
  return { month, day, year };
}

/**
 * Returns the month-days whose birthdays fall on a local date.
 *
 * Usually just that day. On 28 February of a common year it also returns 29 February, so
 * someone born on the 29th is not skipped three years out of four.
 *
 * @param date - The local date, `YYYY-MM-DD`.
 * @return The month and day pairs to look up.
 */
export function birthdaysOn(date: string): Array<{ month: number; day: number }> {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const days = [{ month, day }];
  if (month === 2 && day === 28 && daysInMonth(year, 2) === 28) days.push({ month: 2, day: 29 });
  return days;
}

/**
 * Returns the age someone turns in a given year, when the birth year is known.
 *
 * @param birthYear - The birth year, or null.
 * @param year - The year of the birthday being announced.
 * @return The age, or null when the birth year is unknown or not before `year`.
 */
export function ageTurning(birthYear: number | null, year: number): number | null {
  if (birthYear === null || birthYear >= year) return null;
  return year - birthYear;
}

/**
 * Formats a stored birthday back as the model sends it: `YYYY-MM-DD` or `MM-DD`.
 *
 * @param birthday - The birthday.
 * @return The string form.
 */
export function formatBirthday(birthday: Birthday): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const monthDay = `${pad(birthday.month)}-${pad(birthday.day)}`;
  return birthday.year === null ? monthDay : `${birthday.year}-${monthDay}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
