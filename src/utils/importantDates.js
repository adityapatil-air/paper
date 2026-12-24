// Important dates are stored as display text ("25 September 2026" or "To be announced").
// Once the month of the latest date is over, the whole set moves forward to the current
// month and keeps its days, so the Call for Papers page never shows an old month.
// Dates the admin sets for a later month stay as they are until that month has passed.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parse = (text) => {
  const m = String(text || '').trim().match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  const month = m ? MONTHS.indexOf(m[2]) : -1;
  return month < 0 ? null : { day: Number(m[1]), months: Number(m[3]) * 12 + month };
};

// Months are counted in India time, where the journal is run, whatever the visitor's timezone.
const currentMonths = (now) => {
  const india = new Date(now.getTime() + 330 * 60 * 1000);
  return india.getUTCFullYear() * 12 + india.getUTCMonth();
};

const format = (day, months) => {
  const year = Math.floor(months / 12);
  const month = months % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${Math.min(day, lastDay)} ${MONTHS[month]} ${year}`;
};

export const rollImportantDates = (dates, now = new Date()) => {
  if (!dates || typeof dates !== 'object') return dates;
  const parsed = Object.entries(dates).map(([label, value]) => [label, value, parse(value)]);
  const latest = Math.max(...parsed.map(([, , p]) => (p ? p.months : -Infinity)));
  const shift = currentMonths(now) - latest;
  if (!Number.isFinite(shift) || shift <= 0) return dates;
  return Object.fromEntries(parsed.map(([label, value, p]) => [label, p ? format(p.day, p.months + shift) : value]));
};

// Shown until the saved dates load, or if they can't be loaded.
export const defaultImportantDates = (now) => rollImportantDates({
  'Manuscript Submission Deadline': '25 September 2026',
  'Notification of Acceptance': '27 September 2026',
  'Final Camera-Ready Paper Due': '29 September 2026',
  'Publication Date': '30 September 2026',
}, now);
