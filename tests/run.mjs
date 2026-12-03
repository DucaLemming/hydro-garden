import assert from 'node:assert/strict';
import { deriveRuns, syncLearn, learnModel, dropRun, archiveRun, plantRuns } from '../js/learn.js';
import { DEFAULT_SETTINGS, geo, layers, waterTargets, mark } from '../js/geometry.js';
import { PLANTS, plantMap } from '../js/plants.js';
import { buildSchedule, milestones, plantDays, stageOf, DEFAULT_GROWTH, SLOT_IDS } from '../js/schedule.js';
import { problemsFor, PROBLEMS } from '../js/plants.js';
import { calendarItems, toICS } from '../js/ics.js';
import { CATS } from '../js/schedule.js';
import { addDays, diffDays } from '../js/util.js';

const s = structuredClone(DEFAULT_SETTINGS);
const g = geo(s);
assert.equal(g.min, 17.5); assert.equal(g.inMax, 21); assert.equal(g.inMin, 4.5);
const pm = plantMap();
const L = layers(s, pm.basil);
console.log('basil layers', L.base, L.plugTop, L.free, L.topDress, 'dip', L.dip, 'press', L.mustPress, L.jam);
assert.equal(L.base, 15); assert.ok(L.plugTop > 50 && L.plugTop < 60);
const T = layers(s, pm.thyme); console.log('thyme', T.base, T.plugTop, T.warnings);
assert.ok(T.base > g.inMax);
const O = layers(s, pm['spring-onion-root']); console.log('onion', O.seat, O.fillTop);
const wt = waterTargets(s); console.log('germ', wt.germ.fill.text, '|', wt.germ.low.text, '| grow', wt.grow.fill.text, '|', wt.grow.low.text, 'gap@min', wt.grow.gapAtMin);
assert.equal(wt.germ.fill.h, 34); assert.equal(wt.grow.low.h, 17.5);
for (const p of PLANTS) {
  assert.ok(p.germ[0] <= p.germ[1] && p.trueLeaves <= p.roots && p.how && p.tips, p.id);
  assert.ok(p.keep <= p.seeds[1] || p.keep >= p.seeds[1], p.id);
  if (p.life) assert.ok(p.life > p.harvest, p.id);
  layers(s, p);
}
assert.equal(new Set(PLANTS.map(p => p.id)).size, PLANTS.length);
const today = '2026-11-12';
const plan = { A1: 'chili', A2: 'basil', A3: 'parsley', A4: 'pak-choi', B1: 'basil', B2: 'chives', B3: 'spring-onion-root', C1: 'coriander', C2: 'lettuce', C3: 'rocket', C4: 'lettuce' };
const state = { settings: s, slots: Object.fromEntries(SLOT_IDS.map(id => [id, { plant: plan[id], sown: today }])), done: {}, tankLastChange: null };
const sch = buildSchedule(state, pm, today);
console.log(sch.tasks.length, 'tasks; tank', sch.tank.lowerDate, sch.tank.fertStart, sch.tank.fertHalf, sch.warnings);
assert.equal(new Set(sch.tasks.map(t => t.id)).size, sch.tasks.length);
for (const t of sch.tasks.slice(0, 400)) assert.ok(CATS[t.cat] && t.title && t.detail && /^\d{4}-\d\d-\d\d$/.test(t.date));
// entering an observed date shifts later tasks
const st2 = structuredClone(state); st2.slots.A2.sprouted = addDays(today, 14);
const hk = `A2:${today}:harvest:`, h1 = sch.tasks.find(t => t.id.startsWith(hk)).date, h2 = buildSchedule(st2, pm, today).tasks.find(t => t.id.startsWith(hk)).date;
assert.ok(diffDays(h2, h1) > 0, 'late sprout delays harvest');
// late re-sow warns
const st3 = structuredClone(state); st3.slots.C1 = { plant: 'coriander', sown: addDays(today, 50) };
assert.ok(buildSchedule(st3, pm, addDays(today, 50)).warnings.length === 1);
const items = calendarItems(sch, state, today, CATS); const ics = toICS(items);
assert.ok(!ics.includes('RRULE') && ics.split('BEGIN:VEVENT').length - 1 === items.length);
// every calendar entry is made of tasks that the plan shows, and every open task from today on is in the calendar
{ const open = sch.tasks.filter(t => t.date >= today); const keys = new Set(open.map(t => `${t.date}:${t.cat}`));
  assert.deepEqual([...keys].sort(), items.map(i => i.key).sort());
  assert.ok(sch.tasks.some(t => t.id.startsWith('tank:check:')));
  const wc = new Set(sch.tasks.filter(t => t.waterChange).map(t => t.date)); assert.ok(!sch.tasks.some(t => t.id.startsWith('tank:check:') && wc.has(t.date))); }
for (const line of ics.split('\r\n')) assert.ok([...line].length <= 75, line);
console.log(items.length, 'calendar items');
console.log(sch.tasks.slice(0, 60).map(t => `${t.date} ${t.cat.padEnd(7)} ${t.title}`).join('\n'));
// sprout checks repeat every 2 days until recorded, and missed ones do not pile up
{ const cid = `C1:${today}:sprout:`;
  const c0 = sch.tasks.filter(t => t.id.startsWith(cid)).map(t => t.date);
  assert.ok(c0.length >= 5 && diffDays(c0[1], c0[0]) === 2, 'repeating checks');
  const later = addDays(today, 12), sl = buildSchedule(state, pm, later).tasks.filter(t => t.id.startsWith(cid));
  assert.equal(sl.filter(t => t.date <= later).length, 1, 'only the latest past check stays');
  const st4 = structuredClone(state); st4.slots.C1.sprouted = addDays(today, 8);
  assert.equal(buildSchedule(st4, pm, today).tasks.filter(t => t.id.startsWith(cid)).length, 0, 'recording sprouts ends the checks'); }
// learned durations drive the schedule
{ const base = structuredClone(state), M = learnModel(base, pm), r = pm.rocket;
  assert.ok(sch.tasks.every(t => /^\d{4}-\d\d-\d\d$/.test(t.date)), 'no broken dates');
  const est = { sprout: { d: 4 }, leaves: { d: 9 }, harvest: { d: 50 }, life: { d: 60 } };
  const m = milestones(base.slots.C3, r, est);
  assert.equal(m.harvest, addDays(m.tl, 50)); assert.equal(m.tl, addDays(today, 13)); assert.equal(m.end, addDays(m.harvest, 60));
  const old = milestones(base.slots.C3, r, 1.8); assert.equal(old.harvest, addDays(old.tl, Math.round((r.harvest - r.trueLeaves) * 1.8)), 'manual factor kept');
  assert.equal(plantDays(r, est).harvest, 4 + 9 + 50);
  // harvests of other lettuces move the lettuce harvest task later
  const st5 = structuredClone(base); st5.learn = [40, 42, 45].map((d, i) => ({ p: 'lettuce', s: 'harvest', d: d + 30, min: false, at: '2026-10-01', run: `Z@${i}` }));
  const hC = s => buildSchedule(s, pm, today).tasks.find(t => t.id.startsWith(`C2:${today}:harvest:`)).date;
  assert.ok(hC(st5) > hC(base), 'learned lettuce shifts later');
  const st6 = structuredClone(base), press = addDays(today, 40); st6.slots.C3.notReady = press;
  assert.ok(milestones(st6.slots.C3, r, M.forPlant('rocket')).harvest >= addDays(press, 7), 'not ready pushes a week on');
  const st7 = structuredClone(base); st7.slots.C3.firstHarvest = addDays(today, 30);
  assert.ok(!buildSchedule(st7, pm, today).tasks.some(t => t.id.startsWith(`C3:${today}:harvest:`)));
  assert.ok(M.gsRatio('rocket') > 2 && M.gsRatio('curly-parsley') === null, 'growstuff ratio, absurd medians ignored');
  const st10 = structuredClone(base); st10.growstuff = { rocket: { h: 30, at: '2026-12-01T00:00:00Z' } };
  assert.ok(learnModel(st10, pm).forPlant('rocket').harvest.d < M.forPlant('rocket').harvest.d, 'refreshed growstuff used'); }
// weekly check on Mondays, manual stage override, ready / end observations
{ const wk = sch.tasks.filter(t => t.id.startsWith('tank:weekly:'));
  assert.ok(wk.length >= 10 && wk.every(t => new Date(`${t.date}T12:00`).getDay() === 1), 'Monday checks');
  const r = pm.rocket, sl = structuredClone(state.slots.C3), d = addDays(today, 40);
  assert.equal(stageOf(sl, r, d).key, 'germ', 'no sprouts recorded stays germinating'); sl.sprouted = addDays(today, 3);
  assert.equal(stageOf(sl, r, d).key, 'harvest');
  sl.log = [{ date: d, stage: 'grow', problems: [], note: '' }];
  const o = stageOf(sl, r, d); assert.ok(o.key === 'grow' && o.manual, 'manual wins');
  sl.ready = addDays(today, 30); assert.equal(milestones(sl, r).harvest, sl.ready);
  sl.endSeen = addDays(today, 45); assert.equal(milestones(sl, r).end, sl.endSeen);
  for (const p of PLANTS) for (const k of [...problemsFor(p).own, ...problemsFor(p).general]) assert.ok(PROBLEMS[k], `${p.id}:${k}`); }
// Task 1: results log per plant
{ const st = structuredClone(state); st.learn = [];
  st.slots.C3 = { ...st.slots.C3, plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-04', trueLeaves: '2026-11-12', firstHarvest: '2026-12-10', ready: null, notReady: null, endSeen: null, notYet: {} };
  const e = deriveRuns(st, pm).filter(x => x.run === 'C3@2026-11-01');
  assert.deepEqual(e.map(x => [x.s, x.d, x.min]).sort(), [['harvest', 28, false], ['leaves', 8, false], ['sprout', 3, false]]);
  syncLearn(st, pm); st.slots.C3 = { ...st.slots.C3, sown: '2026-12-11', sprouted: null, trueLeaves: null, firstHarvest: null };
  syncLearn(st, pm); assert.equal(st.learn.filter(x => x.run === 'C3@2026-11-01').length, 3, 'old run kept after resow');
  st.slots.C3 = { ...st.slots.C3, sown: '2026-11-01', sprouted: '2026-11-04', plant: 'lettuce' }; syncLearn(st, pm);
  assert.ok(!st.learn.some(x => x.run === 'C3@2026-11-01' && x.p === 'rocket'), 'plant fix removes old plant entries');
  assert.ok(st.learn.some(x => x.run === 'C3@2026-11-01' && x.p === 'lettuce' && x.s === 'sprout'));
  st.slots.C3.sprouted = null; syncLearn(st, pm);
  assert.ok(!st.learn.some(x => x.run === 'C3@2026-11-01' && x.s === 'sprout'), 'cleared date removes its result');
  st.slots.C2 = { ...st.slots.C2, sown: '2026-11-01', sprouted: null, trueLeaves: '2026-11-12', firstHarvest: '2026-11-10', ready: null };
  assert.ok(!deriveRuns(st, pm).some(x => x.run === 'C2@2026-11-01' && x.s === 'harvest'), 'harvest before leaves ignored'); }
// Task 2: the model
{ const st = structuredClone(state); st.learn = []; for (const id of SLOT_IDS) st.slots[id] = { plant: null, sown: null }; const M0 = learnModel(st, pm);
  assert.equal(M0.forPlant('rocket').sprout.n, 0);
  let k = 0; const add = (p, s, d, min = false) => st.learn.push({ p, s, d, min, at: '2026-10-01', run: `X@${k++}` });
  [40, 44].forEach(d => add('rocket', 'harvest', d));
  const M = learnModel(st, pm), r = M.forPlant('rocket').harvest, r0 = M0.forPlant('rocket').harvest;
  assert.ok(r.d >= 38 && r.d <= 46 && r.n === 2 && r.lo < r.d && r.hi > r.d, JSON.stringify(r));
  assert.ok(r.hi - r.lo < r0.hi - r0.lo, 'range narrows');
  const dp = Math.abs(M.forPlant('pak-choi').harvest.d - M0.forPlant('pak-choi').harvest.d), dl = Math.abs(M.forPlant('lettuce').harvest.d - M0.forPlant('lettuce').harvest.d);
  assert.ok(dp > dl, `family learns more than unrelated plants (${dp} vs ${dl})`);
  const st2 = structuredClone(st); st2.learn = []; const b = learnModel(st2, pm).forPlant('chives').harvest.d;
  st2.learn.push({ p: 'chives', s: 'harvest', d: b - 10, min: true, at: '2026-10-01', run: 'Y@1' });
  assert.equal(learnModel(st2, pm).forPlant('chives').harvest.d, b, 'early minimum ignored');
  st2.learn.push({ p: 'chives', s: 'harvest', d: b + 20, min: true, at: '2026-10-01', run: 'Y@2' });
  assert.ok(learnModel(st2, pm).forPlant('chives').harvest.d > b, 'late minimum pushes later');
  const st3 = structuredClone(st); st3.learn = []; st3.slots.C3 = { plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-03' };
  assert.equal(learnModel(st3, pm).forPlant('rocket').sprout.n, 1, 'current slots count without stored log');
  st3.learn.push({ p: 'rocket', s: 'sprout', d: 9, min: false, at: '2026-11-03', run: 'C3@2026-11-01' });
  assert.equal(learnModel(st3, pm).forPlant('rocket').sprout.n, 1, 'stored copy of a current run is not counted twice');
  st3.settings.growthMode = 'manual'; assert.equal(learnModel(st3, pm).forPlant('rocket'), st3.settings.growthFactor ?? DEFAULT_GROWTH); }
// review fixes
{ const st = structuredClone(state); st.learn = [];
  st.slots.C3 = { plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-04' }; syncLearn(st, pm);
  dropRun(st, 'C3'); st.slots.C3 = { plant: 'lettuce', sown: null }; syncLearn(st, pm);
  assert.ok(!st.learn.some(e => e.p === 'rocket'), 'plant change drops the run');
  st.slots.C3 = { plant: 'lettuce', sown: '2026-11-01', sprouted: '2026-11-03' }; syncLearn(st, pm);
  dropRun(st, 'C3'); st.slots.C3.sown = '2026-11-02'; syncLearn(st, pm);
  assert.equal(st.learn.filter(e => e.s === 'sprout').length, 1, 'sown date fix leaves one entry');
  const on = pm['spring-onion-root'], est = learnModel(st, pm).forPlant(on.id), sl = { plant: on.id, sown: '2026-12-01' };
  assert.equal(milestones(sl, on, est).tl, addDays('2026-12-01', plantDays(on, est).tl), 'non-seed plants start at planting'); }
// history per plant, across sowings
{ const st = structuredClone(state); st.learn = []; st.runs = [];
  st.slots.C3 = { plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-04', log: [{ date: '2026-11-10', stage: 'seedling', problems: ['leggy'], note: '' }] }; syncLearn(st, pm);
  archiveRun(st, 'C3', '2026-12-01'); st.slots.C3 = { plant: 'rocket', sown: '2026-12-01', log: [] }; syncLearn(st, pm);
  const h = plantRuns(st, pm, 'rocket');
  assert.equal(h.length, 2); assert.ok(h[0].current && h[0].sown === '2026-12-01', 'current run first');
  assert.equal(h[1].end, '2026-12-01'); assert.equal(h[1].results.sprout.d, 3); assert.equal(h[1].log.length, 1, 'old log kept');
  assert.equal(plantRuns(st, pm, 'basil').length > 0, true); }
console.log('ALL TESTS PASSED');

// --- Google Calendar sync against a fake API
import { sync } from '../js/gcal.js';
{
  const db = new Map(); let seq = 0; const log = [];
  const fake = async (url, o) => {
    const u = new URL(url), p = u.pathname.replace('/calendar/v3', ''); log.push(`${o.method} ${p}`);
    const ok = (j, status = 200) => ({ ok: true, status, json: async () => j });
    if (o.method === 'GET' && /^\/calendars\/[^/]+$/.test(p)) return p.endsWith('gone') ? { ok: false, status: 404, json: async () => ({ error: { message: 'Not Found' } }) } : ok({ id: 'cal1' });
    if (o.method === 'POST' && p === '/calendars') return ok({ id: 'cal1' });
    if (o.method === 'GET') return ok({ items: [...db.values()] });
    if (o.method === 'POST') { const ev = { ...JSON.parse(o.body), id: `e${++seq}` }; db.set(ev.id, ev); return ok(ev); }
    if (o.method === 'PUT') { const id = p.split('/').pop(); db.set(id, { ...JSON.parse(o.body), id }); return ok(db.get(id)); }
    if (o.method === 'DELETE') { db.delete(p.split('/').pop()); return { ok: true, status: 204 }; }
  };
  const base = { clientId: 'x', tz: 'Europe/Berlin', colors: CATS, today, fetchFn: fake, tokenFn: async () => 't' };
  const r1 = await sync({ ...base, calendarId: 'gone', items });
  assert.equal(r1.created, items.length); assert.equal(r1.calendarId, 'cal1');
  const r2 = await sync({ ...base, calendarId: 'cal1', items });
  assert.deepEqual([r2.created, r2.updated, r2.removed, r2.kept], [0, 0, 0, items.length]);
  const changed = items.slice(2).map((it, i) => (i === 0 ? { ...it, title: 'changed' } : it));
  const r3 = await sync({ ...base, calendarId: 'cal1', items: changed });
  assert.deepEqual([r3.created, r3.updated, r3.removed], [0, 1, 2]);
  assert.equal(db.size, items.length - 2);
  console.log('SYNC TESTS PASSED');
}

// --- GitHub sync against a fake API
import { reconcile, repoFromLocation } from '../js/ghsync.js';
{
  let file = { sha: 's0', content: Buffer.from('{"updatedAt":0}').toString('base64') }, n = 0;
  const fake = async (url, o) => {
    if (o.method === 'GET') return { ok: true, status: 200, json: async () => file };
    const b = JSON.parse(o.body);
    if (b.sha !== file.sha) return { ok: false, status: 409, json: async () => ({ message: 'conflict' }) };
    file = { sha: `s${++n}`, content: b.content };
    return { ok: true, status: 200, json: async () => ({ content: { sha: file.sha } }) };
  };
  const base = { token: 't', repo: 'a/b', fetchFn: fake };
  assert.equal((await reconcile({ ...base, local: { updatedAt: 0 } })).action, 'same');
  const a = await reconcile({ ...base, local: { updatedAt: 5, x: 'Räm' } }); assert.equal(a.action, 'pushed');
  const b = await reconcile({ ...base, local: { updatedAt: 0 } }); assert.equal(b.action, 'pulled'); assert.equal(b.state.x, 'Räm');
  assert.equal((await reconcile({ ...base, local: { updatedAt: 5 } })).action, 'same');
  assert.equal(repoFromLocation({ hostname: 'ducalemming.github.io', pathname: '/hydro-garden/' }), 'ducalemming/hydro-garden');
  // separate data repo, empty at first
  let f2 = null;
  const fake2 = async (url, o) => {
    if (o.method === 'GET' && url.includes('/contents/')) return f2 ? { ok: true, status: 200, json: async () => f2 } : { ok: false, status: 404, json: async () => ({}) };
    if (o.method === 'GET') return { ok: true, status: 200, json: async () => ({ id: 1 }) };
    const b2 = JSON.parse(o.body); assert.equal(b2.branch, undefined); f2 = { sha: 'd1', content: b2.content };
    return { ok: true, status: 200, json: async () => ({ content: { sha: 'd1' } }) };
  };
  assert.equal((await reconcile({ token: 't', repo: 'a/data', branch: null, fetchFn: fake2, local: { updatedAt: 9 } })).action, 'pushed');
  assert.equal((await reconcile({ token: 't', repo: 'a/data', branch: null, fetchFn: fake2, local: { updatedAt: 1 } })).action, 'pulled');
  console.log('GITHUB SYNC TESTS PASSED');
}
// index.html must carry the current file versions, or browsers could mix old and new files after an update
{ const { spawnSync } = await import('node:child_process'); const r = spawnSync(process.execPath, [new URL('../tools/stamp.mjs', import.meta.url).pathname, '--check'], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }
