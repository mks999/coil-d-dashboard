// Only curated summaries belong in the public build. Reject extra fields, contact
// details and links (including private attendance sheets and meeting invitations).
const fields = new Set(['date', 'endDate', 'title', 'source', 'points', 'note', 'targets', 'progress', 'actions']);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const isText = s => typeof s === 'string' && s.trim() && !/https?:\/\/|meet\.google\.com|[\w.+-]+@[\w.-]+/i.test(s);

export function validateMeetings(meetings) {
  if (!Array.isArray(meetings) || !meetings.length) throw Error('Expected meetings in data/biweekly.json');
  const dates = new Set();
  for (const m of meetings) {
    const check = (valid, field) => {
      if (!valid) throw Error('Invalid biweekly entry (' + m?.date + '): ' + field);
    };
    check(isDate(m?.date) && !dates.has(m.date), 'missing, invalid or duplicate date');
    dates.add(m.date);
    check(Object.keys(m).every(k => fields.has(k)), 'unexpected field');
    if ('endDate' in m) check(isDate(m.endDate) && m.endDate >= m.date, 'endDate');
    for (const key of ['title', 'source', ...('note' in m ? ['note'] : [])]) check(isText(m[key]), key);
    check(Array.isArray(m.points) && m.points.length && m.points.every(isText), 'points');
    for (const key of ['actions', 'progress', 'targets']) {
      if (key !== 'actions' && !(key in m)) continue;
      check(Array.isArray(m[key]), key);
      for (const row of m[key]) {
        check(Array.isArray(row) && row.length === (key === 'targets' ? 2 : 3) &&
          isText(row[0]) && row.every(cell => cell === '' || isText(cell)) &&
          (key === 'progress' ? row[1] || row[2] : row[1]), key);
      }
    }
  }
  return meetings.sort((a, b) => b.date.localeCompare(a.date));
}
