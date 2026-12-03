import assert from 'node:assert/strict';
import { deriveRuns, syncLearn, learnModel } from '../js/learn.js';
import { DEFAULT_SETTINGS, geo, layers, waterTargets, mark } from '../js/geometry.js';
import { PLANTS, plantMap } from '../js/plants.js';
import { buildSchedule, milestones, growthSpeed, stageOf, DEFAULT_GROWTH, SLOT_IDS } from '../js/schedule.js';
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
// growth speed learns from harvests and "not ready yet"
{ const base = structuredClone(state);
  assert.equal(growthSpeed(base, pm, today).f, DEFAULT_GROWTH);
  const r = pm.rocket, tl = milestones(base.slots.C3, r).tl;
  const st5 = structuredClone(base);   // three plants harvested at 2.5x the packet time
  for (const id of ['C2', 'C3', 'C4']) { const p = pm[st5.slots[id].plant]; st5.slots[id].firstHarvest = addDays(milestones(st5.slots[id], p).tl, Math.round((p.harvest - p.trueLeaves) * 2.5)); }
  const g5 = growthSpeed(st5, pm, today); assert.ok(g5.learned && Math.abs(g5.f - 2.5) < 0.15, `learned ${g5.f}`);
  // the learned speed moves the other plants' harvest later
  const hA = s => buildSchedule(s, pm, today).tasks.find(t => t.id.startsWith(`A2:${today}:harvest:`)).date;
  assert.ok(hA(st5) > hA(base), 'others shift later');
  // not ready yet pushes that plant a week on from the press
  const st6 = structuredClone(base), press = addDays(today, 40); st6.slots.C3.notReady = press;
  assert.ok(milestones(st6.slots.C3, r).harvest >= addDays(press, 7));
  assert.ok(growthSpeed(st6, pm, today).learned && growthSpeed(st6, pm, today).f > DEFAULT_GROWTH, 'late not-ready slows the plan');
  const st8 = structuredClone(base); st8.slots.C3.notReady = addDays(today, 5); assert.equal(growthSpeed(st8, pm, today).f, DEFAULT_GROWTH, 'early press is ignored');
  // recording a harvest removes the first-harvest task for that slot
  const st7 = structuredClone(base); st7.slots.C3.firstHarvest = addDays(today, 30);
  assert.ok(!buildSchedule(st7, pm, today).tasks.some(t => t.id.startsWith(`C3:${today}:harvest:`)));
  // manual mode ignores observations
  st5.settings.growthMode = 'manual'; st5.settings.growthFactor = 1.2; assert.equal(growthSpeed(st5, pm, today).f, 1.2); }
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
// per-plant learning with Growstuff as a prior
{ const base = structuredClone(state), sp0 = growthSpeed(base, pm, today);
  assert.ok(sp0.gsRatio('rocket') > 2 && sp0.gsRatio('curly-parsley') === null, 'growstuff ratio, absurd medians ignored');
  assert.ok(sp0.forPlant('rocket') > sp0.forPlant('lettuce'), 'growstuff makes rocket slower than lettuce before own data');
  // two rocket harvests at 1.2x: rocket follows its own data; lettuce (other family) barely moves; pak choi (same family) moves more
  const st9 = structuredClone(base); st9.slots.A4.plant = 'rocket';
  for (const id of ['C3', 'A4']) { st9.slots[id].firstHarvest = addDays(milestones(st9.slots[id], pm.rocket).tl, Math.round((pm.rocket.harvest - pm.rocket.trueLeaves) * 1.2)); }
  st9.slots.B2.plant = 'pak-choi';
  const sp9 = growthSpeed(st9, pm, today);
  assert.ok(Math.abs(sp9.forPlant('rocket') - 1.2) < 0.45 && sp9.forPlant('rocket') < sp0.forPlant('rocket'), `rocket ${sp9.forPlant('rocket')}`);
  const dl = Math.abs(sp9.forPlant('lettuce') - sp0.forPlant('lettuce')), dp = Math.abs(sp9.forPlant('pak-choi') - sp0.forPlant('pak-choi'));
  assert.ok(dp > dl, `family shares more (${dp} vs ${dl})`);
  // the Growstuff refresh stored in state overrides the bundled number
  const st10 = structuredClone(base); st10.growstuff = { rocket: { h: 30, at: '2026-12-01T00:00:00Z' } };
  assert.ok(growthSpeed(st10, pm, today).forPlant('rocket') < sp0.forPlant('rocket')); }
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
