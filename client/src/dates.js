// A date of birth is a calendar date, stored as midnight UTC. Formatting it in the
// browser's own time zone moved it back a day for everyone west of Greenwich
// (1990-01-01 showed as 12/31/1989 in the US), so it is always read as UTC.
export function formatDob(value) {
  if (!value) return '';
  return new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' });
}

// Today's date in the user's own time zone, as YYYY-MM-DD for <input type="date">.
// toISOString() gives the UTC date, which is already tomorrow on a US evening.
export function localToday(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
