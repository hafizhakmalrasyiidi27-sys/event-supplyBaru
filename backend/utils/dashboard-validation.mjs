const DAY_MS = 86_400_000;
const TIME_ZONE = 'Asia/Jakarta';
const wib = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' });

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return null;
  const utc = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(utc) && new Date(utc).toISOString().slice(0, 10) === value ? utc : null;
}

function wibMidnight(date) {
  let instant = date;
  for (let pass = 0; pass < 2; pass++) {
    const zone = wib.formatToParts(instant).find(part => part.type === 'timeZoneName').value;
    const [, hours, minutes, seconds = '0'] = /^GMT\+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone);
    instant = date - (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
  }
  return new Date(instant).toISOString();
}

export function validateDashboardQuery(query) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (query === null || typeof query !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(query))) {
    add('query', 'Must be an object');
    return { errors };
  }
  if (Reflect.ownKeys(query).some(key => !['fromDate', 'toDate'].includes(key))) add('query', 'Unsupported field');

  const { fromDate, toDate } = query;
  const hasRange = Object.hasOwn(query, 'fromDate') || Object.hasOwn(query, 'toDate');
  const from = hasRange ? calendarDate(fromDate) : null;
  const to = hasRange ? calendarDate(toDate) : null;
  if (hasRange && from === null) add('fromDate', 'Use a calendar date in YYYY-MM-DD format');
  if (hasRange && to === null) add('toDate', 'Use a calendar date in YYYY-MM-DD format');
  if (from !== null && to !== null && from > to) add('toDate', 'Must be on or after fromDate');
  if (errors.length) return { errors };

  return { errors, data: {
    period: { fromDate: fromDate ?? null, toDate: toDate ?? null, timeZone: TIME_ZONE },
    start: from === null ? null : wibMidnight(from),
    end: to === null ? null : wibMidnight(to + DAY_MS),
  } };
}
