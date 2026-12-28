// Build the dashboard page from a PostEditMe pull (output of pem-pull.js).
// Usage: node build-dashboard.mjs <pull.json> <index.template.html> <history-dir> <out.html> [latest.json]
//   history-dir  one snapshot per day (YYYY-MM-DD.json, dashboard data format); the trend compares the
//                new data with the latest snapshot from an earlier day
//   latest.json  optional copy of the newest dashboard data, e.g. for an Apps Script to read
// Project display names come from project-names.json next to this script (edit it to rename).
// Offline: node automation/build-dashboard.mjs --snapshot (keeps all saved data and timestamps).
// The Speech recordings tab in the template is left as it is (it does not come from PostEditMe).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMeetings } from './biweekly.mjs';
import { fileProgress } from './posteditme.mjs';
//   consortium.json  optional 6th argument: output of consortium.mjs for the Consortium view
process.env.TZ = 'Asia/Kolkata';
const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, '..', 'data');
const offline = process.argv[2] === '--snapshot';
const [pullFile, templateFile, historyDir, outFile, latestFile, consortiumFile] = offline
  ? [join(dataDir, 'dashboard.json'), join(here, 'index.template.html'), join(dataDir, 'history'),
     join(here, '..', 'index.html'), null, join(dataDir, 'consortium.json')]
  : process.argv.slice(2);

const LANGS = ['Bangla', 'Maithili', 'Santali', 'Odia'];          // display order
const REFRESH_SECONDS = 900;                                        // open page reloads itself every 15 minutes
const namesFile = join(here, 'project-names.json');
const NAMES = existsSync(namesFile) ? JSON.parse(readFileSync(namesFile, 'utf8')) : {};

const pull = JSON.parse(readFileSync(pullFile, 'utf8'));
const template = readFileSync(templateFile, 'utf8');
const meetings = validateMeetings(JSON.parse(readFileSync(join(dataDir, 'biweekly.json'), 'utf8')));
if (!template.includes('@@BIWEEKLY@@')) throw Error('Template has no @@BIWEEKLY@@ slot');

// ---- dates --------------------------------------------------------------------------
const at = new Date(offline ? pull.asOf : pull.at);
const pad = n => String(n).padStart(2, '0');
const today = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = d => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;            // "23 Dec"
const nowLabel = `${short(today)} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
const asOf = `${pad(at.getDate())}.${pad(at.getMonth() + 1)}.${at.getFullYear()} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
const fullDate = md => {                                            // file rows carry MM-DD
  if (!md || md === '0') return null;
  let y = at.getFullYear();
  if (`${y}-${md}` > today) y--;
  return `${y}-${md}`;
};
const cleanName = n => n == null ? null
  : n.replace(/^IIT\s+Patna\s+(Bengali|Bangla|Maithili|Santhali|Santali|Odia|Odiya)\s+/i, '').trim();
const displayName = (id, raw) => NAMES[id]
  ?? raw.replace(/[-_](hin|partshin)[-_]?[a-z]{3}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---- dashboard data -------------------------------------------------------------------
const problems = [];
function fromPull() {
  const projects = [], records = [];
  for (const [lang, ps] of pull.ws) {
    if (!LANGS.includes(lang)) continue;
    for (const [id, rawName, counts, files] of ps) {
      const stages = counts.slice(0, 3);
      if (stages[0] + stages[1] + stages[2] === 0) continue;       // nothing assigned yet: keep off the bars
      const check = [0, 0, 0];
      for (const row of files) {
        const [cur, peN, pd, r1N, rd, ownerN, od] = row.split('|');
        const stage = Number(cur);
        if (![0, 1, 2].includes(stage)) continue;
        const nameAt = i => (Number(i) >= 0 ? cleanName(pull.names[i]) : null);
        check[stage]++;
        records.push({ p: id, stage, post: nameAt(peN), pd: fullDate(pd), review: nameAt(r1N), rd: fullDate(rd), owner: nameAt(ownerN), od: fullDate(od) });
      }
      if (check.join() !== stages.join()) problems.push(`${id}: files ${check} vs counts ${stages}`);
      projects.push({ lang, name: displayName(id, rawName), id, stages });
    }
  }
  projects.sort((a, b) => LANGS.indexOf(a.lang) - LANGS.indexOf(b.lang));
  return { projects, records, archive: {} };
}
const { projects, records, archive } = offline ? pull : fromPull();

// ---- trend against the latest earlier day -----------------------------------------------
mkdirSync(historyDir, { recursive: true });
const earlier = readdirSync(historyDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < today).sort();
let prevById = new Map(), prevLabel = 'Earlier', prevNote = 'No earlier snapshot yet; figures are shown unchanged.';
if (earlier.length) {
  const prevDay = earlier[earlier.length - 1].slice(0, 10);
  const prev = JSON.parse(readFileSync(join(historyDir, `${prevDay}.json`), 'utf8'));
  prevById = new Map(prev.projects.map(p => [p.id, p.stages]));
  prevLabel = short(prevDay);
  prevNote = `Compared with the last snapshot from ${prevLabel}. Projects that are new since then are shown unchanged.`;
}
if (!offline) for (const p of projects) p.prev = prevById.get(p.id) ?? p.stages;
const data = { projects, records, archive };
const dataJson = JSON.stringify(data);

// ---- fill the template ---------------------------------------------------------------------
const tokens = {
  '{{REFRESH_META}}': `<meta http-equiv="refresh" content="${REFRESH_SECONDS}">`,
  '{{AS_OF}}': asOf,
  '{{PREV_NOTE}}': prevNote,
  '{{PREV_LABEL_JSON}}': JSON.stringify(prevLabel),
  '{{NOW_LABEL_JSON}}': JSON.stringify(nowLabel),
  '{{PREV_LABEL}}': prevLabel,
  '{{NOW_LABEL}}': nowLabel,
  '{{TODAY}}': today,
};
let page = template;
for (const [k, v] of Object.entries(tokens)) page = page.split(k).join(v);
if (!page.includes('@@DATA@@')) throw new Error('Template has no @@DATA@@ slot');
page = page.replace('@@DATA@@', () => dataJson.replace(/</g, '\\u003c'));
let consortiumJson = 'null';
if (consortiumFile && existsSync(consortiumFile)) consortiumJson = readFileSync(consortiumFile, 'utf8').trim();
else if (page.includes('@@CONSORTIUM@@')) console.log('Note: no consortium data; the Consortium view will say it is unavailable.');
page = page.replace('@@CONSORTIUM@@', () => consortiumJson.replace(/</g, '\\u003c'));
const left = page.match(/\{\{[A-Z_]+\}\}/g);
if (left) throw new Error('Unfilled template placeholders: ' + [...new Set(left)].join(', '));
page = page.replace('@@BIWEEKLY@@', () => JSON.stringify(meetings).replace(/</g, '\\u003c'));
if (!page.includes('@@POSTEDITME@@')) throw Error('Template has no @@POSTEDITME@@ slot');
const progress = fileProgress(historyDir, offline ? null : pull);
page = page.replace('@@POSTEDITME@@', () => JSON.stringify(progress).replace(/</g, '\\u003c'));
if (progress) console.log('Included PostEditMe file progress for ' + progress.workspaces.length + ' workspaces as of ' + progress.asOf);

if (!offline) {
  writeFileSync(join(historyDir, `${today}.json`), dataJson);
  if (latestFile) writeFileSync(latestFile, JSON.stringify({ asOf: pull.at, ...data }));
}
console.log(`Included ${meetings.length} meeting summaries through ${meetings[0].date}`);

const tmp = outFile + '.tmp';                                       // atomic replace
writeFileSync(tmp, page);
renameSync(tmp, outFile);

const total = projects.reduce((a, p) => a.map((v, i) => v + p.stages[i]), [0, 0, 0]);
console.log(`Built ${outFile}: ${projects.length} projects, ${records.length} files (PE ${total[0]} / R1 ${total[1]} / R2 ${total[2]}), trend vs ${prevLabel}`);
if (problems.length) { console.log(`WARNING: count mismatches: ${problems.join('; ')}`); process.exitCode = 3; }
