import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { validateMeetings } from './biweekly.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const archive = JSON.parse(readFileSync(join(here, '../data/biweekly.json'), 'utf8'));
const example = { date: '2025-03-10', title: 'Test', points: ['Decision'], source: 'Minutes', actions: [] };

test('sort meetings by date and reject malformed or private fields', () => {
  const newer = { ...example, date: '2026-03-10' };
  assert.deepEqual(validateMeetings([example, newer]), [newer, example]);
  assert.throws(() => validateMeetings([example, example]), /duplicate/);
  for (const bad of [
    { date: '2025-02-29' }, { endDate: '2025-03-01' }, { points: [] }, { actions: [['Team']] },
    { attendance: [] }, { note: 'person@example.org' }, { source: 'https://example.org' }
  ]) assert.throws(() => validateMeetings([{ ...example, ...bad }]), /Invalid biweekly/);
});

test('a scheduled build embeds the full archive and the new project data together', t => {
  const dir = mkdtempSync(join(tmpdir(), 'coil-d-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pull = join(dir, 'pull.json'), page = join(dir, 'index.html');
  writeFileSync(pull, JSON.stringify({
    at: '2026-01-01T20:00:00Z', names: ['Example'],
    ws: [['Bangla', [['sample', 'Example', [1, 0, 0], ['0|0|01-02|-1|0|-1|0']]]]]
  }));
  execFileSync(process.execPath, [join(here, 'build-dashboard.mjs'), pull,
    join(here, 'index.template.html'), dir, page, join(dir, 'dashboard.json'), join(here, '../data/consortium.json')]);
  const html = readFileSync(page, 'utf8');
  assert.doesNotMatch(html, /@@[A-Z]+@@|\{\{[A-Z_]+\}\}/);
  const embedded = id => JSON.parse(html.split('id="' + id + '">')[1].split('</script>')[0]);
  assert.deepEqual(embedded('bw-data'), validateMeetings(archive));
  assert.equal(embedded('data').records[0].pd, '2026-01-02');
  assert.ok(embedded('cons-data').reports.length);
  assert.ok(embedded('rec-data').rows.length);
  assert.match(html, /data-section="biweekly"/);
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(code);
});
