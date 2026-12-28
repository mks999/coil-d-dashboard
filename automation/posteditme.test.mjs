import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileProgress, normalizeProjects, workspaces } from './posteditme.mjs';
import pem from './pem-pull.js';

const keys = Object.keys(workspaces);
const saved = JSON.parse(readFileSync(new URL('../data/history/posteditme.json', import.meta.url)));
const reply = body => ({ status: 200, headers: {}, body });
const config = { consortiumKeys: keys, gapMs: 0, sleep: async () => {} };

test('the saved project counts cover all institute pairs, transcription agents and other workspaces', () => {
  // The most recent report may still be in progress.
  const { reports } = JSON.parse(readFileSync(new URL('../data/consortium.json', import.meta.url)));
  const pairs = reports.find(r => r.pairs.length === 20).pairs;
  const meta = Object.values(workspaces);
  assert.deepEqual(Object.keys(saved.projects).sort(), [...keys].sort());
  assert.deepEqual(normalizeProjects(saved.projects), saved.projects);
  assert.deepEqual(meta.filter(w => w.kind === 'Language pairs').map(w => [w.inst,
    w.label.replace('Hindi → ', '').replace(' → ', '-')]).sort(), pairs.map(p => [p.inst,p.pair]).sort());
  assert.equal(meta.filter(w => w.kind === 'Transcription').length, 6);
  assert.equal(meta.filter(w => !w.inst).length, 4);
});

test('all project rows survive a simulated refresh, using four people lists and no additional identities', async () => {
  const people = [], projects = [];
  const result = await pem.pemPull({ ...config, get: async path => {
    const {pathname,searchParams:p} = new URL(path, 'https://example.invalid');
    const ws=p.get('agent'), rows=saved.projects[ws];
    if(pathname === '/api/v2/stats/workspace-users'){
      people.push(ws);
      return reply({users:[]});
    }
    if(pathname === '/api/v2/projects'){
      projects.push(ws);
      return reply({projects:rows.map(([name],i)=>({projectId:'test-'+i,name}))});
    }
    const i=Number(pathname.match(/\/test-(\d+)\/tasks$/)[1]);
    const user={userName:'Test only',userId:'test@example.invalid'};
    const stages=[
      {currentStage:'post_edit',stages:{post_edit:{assignee:user.userId}}},
      {currentStage:'review',stages:{post_edit:{status:'submitted'}}},
      {currentStage:'review2',stages:{post_edit:{status:'approved'}}},
      {fileComplete:true},
      {currentStage:'post_edit',stages:{post_edit:{}}}
    ];
    const tasks=rows[i].slice(1).flatMap((n,k)=>Array(n).fill({workflow:stages[k],assignment:{assignee:user}}));
    const page=Number(p.get('page')||1);
    return reply({tasks:tasks.slice((page-1)*50,page*50),pagination:{page,pageCount:Math.ceil(tasks.length/50)}});
  }});
  assert.deepEqual(projects.sort(), [...keys].sort());
  assert.deepEqual(people.sort(), Object.keys(pem.PEM_WORKSPACES).sort());
  assert.deepEqual(result.ws.map(([name])=>name),Object.values(pem.PEM_WORKSPACES));
  assert.deepEqual(result.consortium,saved.projects);
  assert.doesNotMatch(JSON.stringify(result.consortium),/Test only|example\.invalid/);
});

test('denied or malformed workspace data keeps the last snapshot and rate limits stop requests', async () => {
  for(const response of [{status:403,headers:{}}, reply({}), reply({projects:[]})]){
    const result=await pem.pemPull({...config,workspaces:{},get:async()=>response});
    assert.equal(result.consortium,undefined);
  }
  let n=0;
  await assert.rejects(pem.pemPull({...config,workspaces:{},get:async()=>{
    n++;
    return {status:429,headers:{'retry-after':600}};
  }}), /Rate limited.*600/);
  assert.equal(n,1);
  await assert.rejects(pem.pemPull({...config,workspaces:{},get:async()=>
    ({...reply({}),headers:{'ratelimit-remaining':'19'}})}),/requests left/);
});

test('snapshot writes preserve dates on unchanged, old, incomplete or offline input', t=>{
  const dir=mkdtempSync(join(tmpdir(),'coil-d-progress-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const at='2026-12-01T10:00:00.000Z',newer='2026-12-03T10:00:00.000Z';
  const consortium=structuredClone(saved.projects);
  assert.equal(fileProgress(dir,null),null);
  const first=fileProgress(dir,{at,consortium});
  assert.deepEqual(fileProgress(dir,{at:newer,consortium}),first);
  assert.throws(()=>fileProgress(dir,{at:newer,consortium:{}}),/Missing workspace/);
  consortium[keys[0]][0][1]=-1;
  assert.throws(()=>fileProgress(dir,{at:newer,consortium}),/Invalid project/);
  assert.deepEqual(fileProgress(dir,null),first);
  consortium[keys[0]][0]=['contact@example.invalid',0,1,2,3,4];
  const next=fileProgress(dir,{at:newer,consortium});
  assert.equal(next.asOf,newer);
  assert.doesNotMatch(JSON.stringify(next),/contact@example/);
  assert.deepEqual(fileProgress(dir,{at,consortium:saved.projects}),next);
});
