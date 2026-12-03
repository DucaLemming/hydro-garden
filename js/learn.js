// Learns how long each plant takes in this tray, stage by stage, from every result you record.
// Results are kept per plant in state.learn and survive resowing, so a new basil starts from what earlier basils did.
import { addDays, diffDays } from './util.js';
import { familyOf } from './plants.js';
import { gsDays } from './growstuff.js';

export const DEFAULT_GROWTH = 1.8;   // starting guess: seedling to harvest takes this many times the packet time
const PRIOR_SD = 0.35, OBS_SD = 0.2, Z80 = 1.2816;

export const LEARN_STAGES = ['sprout', 'leaves', 'harvest', 'life'];
const germMid = p => Math.round((p.germ[0] + p.germ[1]) / 2);

// All results of the plants now in the tray, read fresh from their slots.
export function deriveRuns(state, plants) {
  const out = [];
  for (const id of Object.keys(state.slots || {})) {
    const sl = state.slots?.[id], p = plants[sl?.plant];
    if (!p || !sl.sown) continue;
    const run = `${id}@${sl.sown}`, ny = sl.notYet || {};
    const put = (s, from, to, min = false) => {
      if (!from || !to) return;
      const d = diffDays(to, from);
      if (d >= 1 && isFinite(d)) out.push({ p: p.id, s, d, min, at: to, run });
    };
    const seed = p.start === 'seed';
    if (seed) { put('sprout', sl.sown, sl.sprouted); if (!sl.sprouted) put('sprout', sl.sown, ny.sprout, true); }
    if (sl.sprouted) { put('leaves', sl.sprouted, sl.trueLeaves); if (!sl.trueLeaves) put('leaves', sl.sprouted, ny.leaves, true); }
    // Harvest is counted from true leaves: recorded, or estimated from the packet when only sprouting was recorded.
    const tl = sl.trueLeaves || addDays(sl.sprouted || addDays(sl.sown, seed ? germMid(p) : 0), Math.max(2, p.trueLeaves - (seed ? germMid(p) : 0)));
    const fruit = p.cut === 'fruit' && p.flower;
    const got = fruit ? sl.flowers : (sl.firstHarvest || sl.ready);
    put('harvest', tl, got);
    if (!got && sl.notReady) put('harvest', tl, sl.notReady, true);
    if (sl.firstHarvest) { put('life', sl.firstHarvest, sl.endSeen); if (!sl.endSeen) put('life', sl.firstHarvest, ny.life, true); }
  }
  return out;
}

// Keeps state.learn up to date: the runs now in the tray are rewritten from their slots, older runs stay as they are.
export function syncLearn(state, plants) {
  const fresh = deriveRuns(state, plants);
  const now = new Set(Object.keys(state.slots || {}).map(id => state.slots?.[id]?.sown && `${id}@${state.slots[id].sown}`).filter(Boolean));
  state.learn = [...(state.learn || []).filter(e => !now.has(e.run)), ...fresh];
}

// Packet time of each stage, in days.
export function packetDays(p) {
  const g = p.start === 'seed' ? germMid(p) : 0, fruit = p.cut === 'fruit' && p.flower;
  return { sprout: Math.max(1, g), leaves: Math.max(2, p.trueLeaves - g), harvest: Math.max(1, (fruit ? p.flower : p.harvest) - p.trueLeaves), life: p.life ? Math.max(1, p.life - p.harvest) : null };
}

// For each plant and stage: a normal belief about log(days). It starts at the packet time
// (first harvest: also the starting factor and the Growstuff median), shifted by what related plants did,
// and each of your results narrows it. A "not yet" only counts when it is later than the current estimate.
export function learnModel(state, plants) {
  const s = state.settings || {};
  const start = Number(s.growthFactor) > 0 ? Number(s.growthFactor) : DEFAULT_GROWTH;
  const manual = s.growthMode === 'manual';
  const current = deriveRuns(state, plants);
  const now = new Set(Object.keys(state.slots || {}).map(id => state.slots[id]?.sown && `${id}@${state.slots[id].sown}`).filter(Boolean));
  const all = [...(state.learn || []).filter(e => !now.has(e.run) && plants[e.p] && LEARN_STAGES.includes(e.s) && e.d >= 1), ...current];
  const pk = id => packetDays(plants[id]);
  const gsRatio = id => {
    const p = plants[id], h = gsDays(state, id);
    if (!p || !h || p.cut === 'fruit') return null;
    const r = (h - p.trueLeaves) / (p.harvest - p.trueLeaves);
    return r >= 0.6 && r <= 5 ? r : null;
  };
  const cache = {};
  const update = (mu, prec, xs, w = 1) => { for (const x of xs) { const p2 = w / OBS_SD ** 2; mu = (mu * prec + x * p2) / (prec + p2); prec += p2; } return [mu, prec]; };
  const stat = (id, st) => {
    const key = id + st; if (cache[key]) return cache[key];
    const p = plants[id], base = pk(id)[st];
    if (!base) return (cache[key] = null);
    let mu = Math.log(base);
    if (st === 'harvest') { const g = gsRatio(id); mu += g ? (Math.log(start) + Math.log(g)) / 2 : Math.log(start); }
    if (st === 'life') { const h = stat(id, 'harvest'); mu += h.mu - Math.log(pk(id).harvest); }
    else {
      // What other plants did in this stage, compared with their packet time. Related plants count more.
      const fam = familyOf(id); let sw = 0, sr = 0;
      for (const e of all) {
        if (e.s !== st || e.min || e.p === id) continue;
        const b = pk(e.p)[st]; if (!b) continue;
        const w = fam != null && familyOf(e.p) === fam ? 0.5 : 0.15;
        sw += w; sr += w * (Math.log(e.d) - Math.log(b) - (st === 'harvest' ? Math.log(start) : 0));
      }
      mu += sr / (sw + 1);
    }
    const prior = mu, own = all.filter(e => e.p === id && e.s === st);
    let prec = 1 / PRIOR_SD ** 2;
    [mu, prec] = update(mu, prec, own.filter(e => !e.min).map(e => Math.log(e.d)));
    for (const x of own.filter(e => e.min).map(e => Math.log(e.d)).sort((a, b) => a - b)) if (x > mu) [mu, prec] = update(mu, prec, [x], 0.5);
    const sd = Math.sqrt(1 / prec + OBS_SD ** 2), r = v => Math.max(1, Math.round(Math.exp(v)));
    return (cache[key] = { mu, d: r(mu), lo: r(mu - Z80 * sd), hi: r(mu + Z80 * sd), n: own.length, prior: r(prior) });
  };
  const forPlant = id => {
    if (manual || !plants[id]) return start;
    const o = {}; for (const st of LEARN_STAGES) o[st] = stat(id, st);
    return o;
  };
  const stats = id => (plants[id] ? Object.fromEntries(LEARN_STAGES.map(st => [st, stat(id, st)])) : null);
  return { forPlant, stats, gsRatio, manual, start, results: all };
}

// Forgets the results of the run now in this slot: used when its plant or sowing date is changed or cleared,
// since those results were recorded for a plant or date that turned out to be wrong.
export function dropRun(state, slotId) {
  const sl = state.slots?.[slotId];
  if (!sl?.sown) return;
  const run = `${slotId}@${sl.sown}`;
  state.learn = (state.learn || []).filter(e => e.run !== run);
}

// Keeps the check log of a plant that is being replaced, so its history stays visible after resowing.
export function archiveRun(state, slotId, end) {
  const sl = state.slots?.[slotId];
  if (!sl?.sown || !sl.plant) return;
  const run = `${slotId}@${sl.sown}`;
  state.runs = [...(state.runs || []).filter(r => r.run !== run), { run, p: sl.plant, slot: slotId, sown: sl.sown, end, log: [...(sl.log || [])] }].slice(-200);
}

// Every sowing of one plant, newest first: current ones in the tray, then finished ones,
// each with its results (days per stage) and its check log.
export function plantRuns(state, plants, pid) {
  const res = [...(state.learn || []), ...deriveRuns(state, plants)];
  const resultsOf = run => { const o = {}; for (const e of res) if (e.run === run && (!o[e.s] || (o[e.s].min && !e.min))) o[e.s] = e; return o; };
  const cur = Object.keys(state.slots || {}).filter(id => state.slots[id]?.plant === pid && state.slots[id].sown)
    .map(id => ({ run: `${id}@${state.slots[id].sown}`, slot: id, sown: state.slots[id].sown, end: null, current: true, log: state.slots[id].log || [] }));
  const old = (state.runs || []).filter(r => r.p === pid && !cur.some(c => c.run === r.run)).map(r => ({ ...r, current: false }));
  const runsFromLog = new Set([...cur, ...old].map(r => r.run));
  // Finished sowings recorded before the check log was archived: results only.
  const bare = [...new Set(res.filter(e => e.p === pid && !runsFromLog.has(e.run)).map(e => e.run))]
    .map(run => ({ run, slot: run.split('@')[0], sown: run.split('@')[1] || null, end: null, current: false, log: [] }));
  return [...cur, ...old, ...bare].map(r => ({ ...r, results: resultsOf(r.run) }))
    .sort((a, b) => (a.current !== b.current ? (a.current ? -1 : 1) : (b.sown || '').localeCompare(a.sown || '')));
}
