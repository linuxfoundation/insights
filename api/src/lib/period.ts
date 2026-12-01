// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { NullablePeriodSummary, PeriodSummary } from '../schemas/common.js';

export interface DateRange {
  startDate: string;
  endDate: string;
}

export class InvalidDateRangeError extends Error {
  readonly statusCode = 400;
  readonly code = 'invalid_request';

  constructor(message: string) {
    super(message);
    this.name = 'InvalidDateRangeError';
  }
}

// Same default as earliestPossibleStartDate in frontend/server/data/util.ts.
const defaultStartDate = '2010-01-01';
// The oldest start a caller may ask for. With the end capped at tomorrow, every previous period stays
// in positive years.
const earliestStartDate = '2000-01-01';
const dayMs = 86_400_000;

// Dates are UTC midnights read with UTC getters, so the host time zone never shifts a calendar day.
export const utcMidnight = (day: string) => `${day}T00:00:00Z`;
const parseDay = (day: string) => new Date(utcMidnight(day));
const formatDay = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * dayMs);

// Date rolls an impossible day like 2024-02-31 into the next month, so the round trip must match.
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = parseDay(value);
  return !Number.isNaN(date.getTime()) && formatDay(date) === value;
}

// Tinybird returns Date columns as YYYY-MM-DD and DateTime columns as YYYY-MM-DD HH:mm:ss, both
// UTC. Both land in the T..Z shape toPeriodSummary writes, so every date in a body has one format.
export function toIsoUtc(value: string): string {
  const [day, time] = value.split(' ');
  return time ? `${day}T${time}Z` : utcMidnight(day);
}

// Some pipes declare bucket bounds Nullable(Date). A row without both has no place on the time
// axis; whether a route drops it or answers 503 is the route's call.
export const hasBucketBounds = <T extends { startDate: string | null; endDate: string | null }>(
  row: T,
): row is T & DateRange => typeof row.startDate === 'string' && typeof row.endDate === 'string';

// The pipes take DateTime parameters where the Nuxt data layer sends Luxon's 'yyyy-MM-dd 00:00:00'.
export function toTinybirdRange(range: Partial<DateRange>): Partial<DateRange> {
  const day = (value?: string) => (value === undefined ? undefined : `${value} 00:00:00`);
  return { startDate: day(range.startDate), endDate: day(range.endDate) };
}

// Date.UTC remaps years 0 to 99 onto 1900 to 1999; setUTCFullYear keeps the year as given.
function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

function addMonthsClamped(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = utcDate(year, month + 1, 0).getUTCDate();
  return utcDate(year, month, Math.min(date.getUTCDate(), lastDay));
}

// Measures the span like getPreviousDates in frontend/server/data/util.ts, Luxon month-end clamping
// included. Ends are exclusive, so the comparison period ends where the current one starts.
export function resolvePeriods(
  startDate = defaultStartDate,
  endDate?: string,
  now = new Date(),
): { current: DateRange; previous: DateRange } {
  const today = formatDay(now);
  // The end is exclusive, so tomorrow is the end that takes in today's data so far.
  const tomorrow = formatDay(addDays(parseDay(today), 1));
  const current = { startDate, endDate: endDate ?? today };
  if (current.startDate < earliestStartDate) {
    throw new InvalidDateRangeError(`startDate must be on or after ${earliestStartDate}`);
  }
  if (current.endDate > tomorrow) {
    throw new InvalidDateRangeError(`endDate must be on or before tomorrow (${tomorrow})`);
  }
  const start = parseDay(current.startDate);
  const end = parseDay(current.endDate);
  if (start > end) {
    throw new InvalidDateRangeError('startDate must be on or before endDate');
  }

  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  let monthsEnd = addMonthsClamped(start, months);
  if (monthsEnd > end) {
    months -= 1;
    monthsEnd = addMonthsClamped(start, months);
  }
  const days = (end.getTime() - monthsEnd.getTime()) / dayMs;

  const previousStart = addDays(addMonthsClamped(start, -months), -days);
  return {
    current,
    previous: { startDate: formatDay(previousStart), endDate: current.startDate },
  };
}

// Series routes answer one entry per bucket, so the period and granularity together are capped.
export const MAX_BUCKETS = 1000;

// Buckets the current period touches; weekly buckets start on Sunday, like the pipes'.
export function bucketCount({ startDate, endDate }: DateRange, granularity: string): number {
  const first = parseDay(startDate);
  const last = new Date(Math.max(first.getTime(), parseDay(endDate).getTime() - dayMs));
  const years = last.getUTCFullYear() - first.getUTCFullYear();
  const months = years * 12 + last.getUTCMonth() - first.getUTCMonth();
  switch (granularity) {
    case 'daily':
      return (last.getTime() - first.getTime()) / dayMs + 1;
    case 'weekly': {
      const sunday = (date: Date) => date.getTime() / dayMs - date.getUTCDay();
      return (sunday(last) - sunday(first)) / 7 + 1;
    }
    case 'monthly':
      return months + 1;
    case 'quarterly':
      return (
        years * 4 + Math.floor(last.getUTCMonth() / 3) - Math.floor(first.getUTCMonth() / 3) + 1
      );
    default:
      return years + 1;
  }
}

export function checkBucketCount(query: {
  startDate?: string;
  endDate?: string;
  granularity?: unknown;
}): void {
  if (typeof query.granularity !== 'string') {
    return;
  }
  const buckets = bucketCount(currentPeriod(query), query.granularity);
  if (buckets > MAX_BUCKETS) {
    throw new InvalidDateRangeError(
      `The period spans ${buckets} ${query.granularity} buckets, more than the ${MAX_BUCKETS} allowed; shorten it or use a coarser granularity`,
    );
  }
}

// Only the current range is used; resolvePeriods fills in its defaults and validates both dates.
export function currentPeriod(query: { startDate?: string; endDate?: string }): DateRange {
  return resolvePeriods(query.startDate, query.endDate).current;
}

// Signed, unlike Nuxt's Math.abs, so a drop reads negative just like changeValue.
export function calculatePercentageChange(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return ((current - previous) / previous) * 100;
}

export function toPeriodSummary(
  current: number,
  previous: number,
  range: DateRange,
): PeriodSummary {
  return {
    current,
    previous,
    percentageChange: calculatePercentageChange(current, previous),
    changeValue: current - previous,
    periodFrom: utcMidnight(range.startDate),
    periodTo: utcMidnight(range.endDate),
  };
}

export function toNullablePeriodSummary(
  current: number | null,
  previous: number | null,
  range: DateRange,
): NullablePeriodSummary {
  if (current === null || previous === null) {
    return {
      current,
      previous,
      percentageChange: null,
      changeValue: null,
      periodFrom: utcMidnight(range.startDate),
      periodTo: utcMidnight(range.endDate),
    };
  }
  return toPeriodSummary(current, previous, range);
}
