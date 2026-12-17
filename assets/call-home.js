// Only real call events should contribute to the latest-call index.
// Dates are calendar dates in Vietnam, independent of the device timezone.
export function callDay(value) {
  if (value == null || value === '') return '';
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms + 7 * 3600000).toISOString().slice(0, 10) : '';
}

export function rememberCall(index, row) {
  const stamp = new Date(row?.created_at ?? '').getTime();
  if (!row?.customer_id || !Number.isFinite(stamp) || (row.event_type && row.event_type !== 'call')) return;
  if (!index.has(row.customer_id) || stamp > Date.parse(index.get(row.customer_id))) {
    index.set(row.customer_id, new Date(stamp).toISOString());
  }
}

export function buildLastCalls(rows) {
  const index = new Map();
  for (const row of rows) rememberCall(index, row);
  return index;
}

export function matchesCallFilter(customer, index, filter, today) {
  const last = index.get(customer.id);
  if (filter === 'CALLED') return !!last;
  if (filter === 'TODAY') return callDay(last) === today;
  return true;
}

export function compareLastCall(a, b, index, ascending = false) {
  const x = index.get(a.id), y = index.get(b.id);
  if (!x && y) return 1;
  if (x && !y) return -1;
  const delta = x && y ? (Date.parse(x) - Date.parse(y)) * (ascending ? 1 : -1) : 0;
  return delta || String(a.id).localeCompare(String(b.id));
}

export function callDayLabel(day, today = callDay(new Date())) {
  if (!day) return 'Chưa có nhật ký cuộc gọi';
  const date = day.split('-').reverse().join('/');
  if (day === today) return 'Hôm nay — ' + date;
  const yesterday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  if (day === yesterday) return 'Hôm qua — ' + date;
  return date;
}
