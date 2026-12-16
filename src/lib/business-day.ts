/**
 * Day boundaries in the agency's own time, not the server's.
 *
 * "Today", "this date range" and "which day did this sale happen on" were
 * worked out with `setHours(0, 0, 0, 0)` and `toISOString()`, which use the
 * server's timezone and UTC respectively. On a laptop in India that happens to
 * be right. On Vercel the server runs in UTC, five and a half hours behind, so
 * a sale at 02:00 in Kochi landed on the previous day and "today" began at
 * 05:30.
 *
 * India Standard Time is UTC+05:30 all year — no daylight saving — so a fixed
 * offset is exact, and needs no timezone database.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const BUSINESS_TIME_ZONE = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;

/** `yyyy-mm-dd` of the business day this instant falls in. */
export function businessDayKey(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The first instant of the business day containing `instant`. */
export function startOfBusinessDay(instant: Date): Date {
  const key = businessDayKey(instant);
  return new Date(Date.parse(`${key}T00:00:00.000Z`) - IST_OFFSET_MS);
}

/** The last instant of the business day containing `instant`. */
export function endOfBusinessDay(instant: Date): Date {
  return new Date(startOfBusinessDay(instant).getTime() + DAY_MS - 1);
}

/** Whole business days later (or earlier, if negative). */
export function addBusinessDays(instant: Date, days: number): Date {
  return new Date(instant.getTime() + days * DAY_MS);
}

/**
 * A list filter's `from` / `to` as whole India days: from the first instant of
 * `from`'s day to the last instant of `to`'s. `?to=2026-09-30` arrives as
 * midnight UTC, which on its own would leave out the whole of the 30th.
 *
 * For timestamp columns only (`createdAt`). A date-only column needs
 * `calendarDayRange`: Postgres compares a `@db.Date` against the UTC date of
 * the bound, and the start of the 6th in India is 18:30 UTC on the 5th — so
 * `?from=2026-12-06` would let in everything dated the 5th.
 */
export function businessDayRange(
  from?: Date,
  to?: Date,
): { gte?: Date; lte?: Date } {
  return {
    ...(from && { gte: startOfBusinessDay(from) }),
    ...(to && { lte: endOfBusinessDay(to) }),
  };
}

/**
 * The business day containing `instant`, as a `@db.Date` holds it: midnight UTC.
 *
 * Also what every write to a date-only column goes through (the payload
 * schemas' `.transform(businessDate)`). A date picked in India is local
 * midnight, which JSON sends as 18:30 UTC the day before, and Postgres keeps
 * only that UTC date — so picking the 16th stored the 15th. `"2026-12-16"` and
 * `"2026-12-15T18:30:00.000Z"` both come out as the 16th.
 */
export function businessDate(instant: Date): Date {
  return new Date(`${businessDayKey(instant)}T00:00:00.000Z`);
}

/**
 * A list filter's `from` / `to` for a date-only (`@db.Date`) column —
 * `purchaseDate`, `invoiceDate`, `Expense.date` — compared on the calendar
 * date itself. Use `businessDayRange` for timestamps.
 */
export function calendarDayRange(
  from?: Date,
  to?: Date,
): { gte?: Date; lte?: Date } {
  return {
    ...(from && { gte: businessDate(from) }),
    ...(to && { lte: businessDate(to) }),
  };
}

/** An instant as the agency reads a date: `dd/mm/yyyy`, in India time. */
export function formatBusinessDate(value: Date | string): string {
  return new Date(value).toLocaleDateString("en-IN", { timeZone: BUSINESS_TIME_ZONE });
}

/** An instant as the agency reads a date and time, in India time. */
export function formatBusinessDateTime(value: Date | string): string {
  return new Date(value).toLocaleString("en-IN", { timeZone: BUSINESS_TIME_ZONE });
}
