import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConsortium, refreshSheet, TABS } from './consortium.mjs';
import { refresh } from './refresh.mjs';

const head = 'Institute,Language,Target Sentences,Translation from Scratch,Reviewed & Validated';
const report = 'Progress Dated 16th December 2026\n' + head + '\nIIT Patna,Bangla,"1,00,000","50,000","45,000"\n,Maithili,60000,100,0\n';
const example = {
  parallel: report,
  annotated: 'Institute,Language,TOTAL\nIIT Patna,Maithili,3500',
  asr: 'Institute,Language,Total Sentences,Total Hours\nIIT Patna,Bengali,851,2 hr 6 sec',
  paragraph: 'Progress Dated 16 December 2026\n' + head + '\nIIT Patna,Bengali,2000,731 (6559 sentences),711',
  conversation: head + '\nIIT Patna,Bengali,2000,3 (108 utterances),0',
};
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'coil-d-sheet-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  return dir;
}

test('all five tabs update independently and a repeated read preserves the saved timestamp', async t => {
  const dir = sandbox(t);
  const out = join(dir, 'consortium.json');
  const current = () => JSON.parse(readFileSync(out, 'utf8'));
  const put = (k,text) => writeFileSync(join(dir, k + '.csv'), text);
  for (const [k, csv] of Object.entries(example)) put(k,csv);
  assert.deepEqual(await refreshSheet(out,dir),Object.keys(TABS));
  const initial = current();
  assert.equal(initial.reports[0].pairs[0].translated,50000);
  assert.equal(initial.reports[0].pairs[0].target,100000);
  assert.equal(initial.reports[0].pairs[1].validated,0);
  assert.equal(initial.paragraph.rows[0].translated,'731 (6559 sentences)');
  assert.equal(initial.conversation.date,null);
  assert.equal(initial.asr[0].hours,'2 hr 6 sec');
  assert.deepEqual(await refreshSheet(out,dir),[]);
  assert.deepEqual(current(),initial);
  put('annotated', example.annotated.replace('3500','4100'));
  assert.deepEqual(await refreshSheet(out,dir),['annotated']);
  assert.equal(current().annotated[0].total,'4100');
  assert.deepEqual(current().reports,initial.reports);
  put('parallel','"Progress Dated: 30th December, 2026"\n'+head+'\nIIT Patna,Bangla,100000,51000,\n'+report);
  assert.deepEqual(await refreshSheet(out,dir),['parallel']);
  assert.equal(current().reports[0].date,'2026-12-30');
  assert.equal(current().reports[0].pairs[0].validated,null);
  assert.equal(current().reports[1].pairs.length,2);
  const before = readFileSync(out,'utf8');
  for (const k of Object.keys(TABS)) put(k,'<html>Login</html>');
  // Collect these expected warnings so GitHub does not show them as problems with the live sheet.
  const warnings = [];
  await assert.rejects(refreshSheet(out,dir,message => warnings.push(message)),/No usable tabs/);
  assert.deepEqual(warnings.sort(),Object.keys(TABS).map(k => k + ' - Missing CSV. Keeping previous values.').sort());
  assert.equal(readFileSync(out,'utf8'),before);
});

test('a malformed tab retains its own saved data while other tabs advance and can recover', () => {
  const old = buildConsortium(example);
  const csvs = {...example, annotated: 'Institute,Language,Changed header\nIIT Patna,Maithili,200',
    asr:example.asr.replace('851','900'), paragraph:example.paragraph.replace('731','800')};
  const partial = buildConsortium(csvs,old);
  assert.deepEqual(partial.staleTabs,['annotated']);
  assert.deepEqual(partial.annotated,old.annotated);
  assert.equal(partial.asr[0].sentences,'900');
  assert.match(partial.paragraph.rows[0].translated,/^800/);
  assert.equal(buildConsortium({...csvs,annotated:example.annotated},partial).staleTabs,undefined);
  const older = buildConsortium({...example,parallel:report.replace('2026','2025')},old);
  assert.deepEqual(older.reports,old.reports);
  assert.deepEqual(older.staleTabs,['parallel']);
});

test('the shared updater keeps a sheet-only refresh separate from PostEditMe and dated history', async () => {
  for (const [sheetOK, withPostEditMe, pullOK] of [
    [true,false,false], [true,true,false], [true,true,true], [false,true,true], [false,true,false], [false,false,false],
  ]) {
    const calls = new Map();
    const execute = async (script,args) => {
      calls.set(script,args);
      if(script === 'pull.mjs' && !pullOK) throw Error('Rate limited');
      if(script === 'consortium.mjs' && !sheetOK) throw Error('Sheet unavailable');
    };
    const pending = refresh({execute,withPostEditMe,warn:()=>{}});
    if (!sheetOK && !pullOK) {
      await assert.rejects(pending,/No source refreshed/);
      assert(!calls.has('build-dashboard.mjs'));
    } else {
      assert.deepEqual(await pending,{sheetOK,pullOK});
      const build = calls.get('build-dashboard.mjs');
      if (!pullOK) assert.deepEqual(build,['--snapshot']);
      else assert.equal(build[0],calls.get('pull.mjs')[0]);
    }
    assert(calls.has('consortium.mjs'));
    assert.equal(calls.has('pull.mjs'),withPostEditMe);
  }
});
