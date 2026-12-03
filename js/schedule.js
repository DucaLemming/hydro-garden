// Turns "what is planted where, and when" into dated tasks. Pure functions, no DOM.
import { addDays, diffDays, round } from './util.js';
import { sowText, short, PROBLEMS, familyOf } from './plants.js';
import { gsDays } from './growstuff.js';
import { waterTargets, layers, geo } from './geometry.js';

export const CATS = {
  harvest: { label: 'Harvest', color: '#2f8f4e', gcal: '10' },
  water: { label: 'Water', color: '#2b74c7', gcal: '9' },
  sow: { label: 'Sow and replace', color: '#c8433a', gcal: '11' },
  care: { label: 'Care', color: '#d07a1f', gcal: '6' },
  feed: { label: 'Fertilizer', color: '#b8960a', gcal: '5' },
  fruit: { label: 'Flowers and fruit', color: '#7d55b0', gcal: '3' },
};
export const SLOT_IDS = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3', 'C4'];
export const HORIZON = 140;

// Sprouting and the first true leaves follow the packet times (they matched real plants well).
// Growing from seedling to harvest size depends on light and warmth, so that part is stretched by
// the growth factor f, which the app learns from your own harvests (see growthSpeed below).
export const DEFAULT_GROWTH = 1.8;
const tlOf = (slot, p) => {
  const germMid = Math.round((p.germ[0] + p.germ[1]) / 2);
  const sprout = slot.sprouted || addDays(slot.sown, germMid);
  return slot.trueLeaves || (slot.sprouted ? addDays(slot.sprouted, Math.max(3, p.trueLeaves - germMid)) : addDays(slot.sown, p.trueLeaves));
};
export function milestones(slot, p, f = DEFAULT_GROWTH) {
  if (!slot || !slot.sown || !p) return null;
  const S = slot.sown;
  const germMid = Math.round((p.germ[0] + p.germ[1]) / 2);
  const sprout = slot.sprouted || addDays(S, germMid);
  const tl = tlOf(slot, p);
  const ro = slot.rootsOut || addDays(tl, Math.max(2, p.roots - p.trueLeaves));
  const grow = n => Math.round(Math.max(1, n) * f);
  const flower = p.flower ? (slot.flowers || addDays(tl, grow(p.flower - p.trueLeaves))) : null;
  let harvest = slot.firstHarvest || slot.ready || (p.cut === 'fruit' && flower ? addDays(flower, p.harvest - p.flower) : addDays(tl, grow(p.harvest - p.trueLeaves)));
  // "Not ready yet" pushes this plant's first harvest at least a week past the day it was pressed.
  if (!slot.firstHarvest && !slot.ready && slot.notReady && harvest < addDays(slot.notReady, 7)) harvest = addDays(slot.notReady, 7);
  const end = slot.endSeen || (p.life ? addDays(harvest, grow(p.life - p.harvest)) : null);
  const shape = p.shape ? addDays(tl, grow(p.shape - p.trueLeaves)) : null;
  return { S, sprout, tl, ro, flower, harvest, end, shape, f, sproutFrom: addDays(S, p.germ[0]), sproutBy: addDays(S, p.germ[1]) };
}

// Learns how much longer than the packet time each plant takes, from seedling to first harvest.
// Every plant type gets its own factor, a weighted mean (in log space, as factors multiply) of:
//   your own harvests of that plant (strongest), harvests of related plants, harvests of any plant,
//   the Growstuff gardeners' median for that plant, and the starting value.
// A recorded harvest or "ready" counts fully; a "not ready yet" counts half (it is only a lower bound).
// With a few of your own harvests, your data outweighs everything else.
export function growthSpeed(state, plants, today) {
  const s = state.settings || {};
  const start = Number(s.growthFactor) > 0 ? Number(s.growthFactor) : DEFAULT_GROWTH;
  const manual = s.growthMode === 'manual';
  const obs = [];
  for (const id of SLOT_IDS) {
    const slot = state.slots[id], p = plants[slot?.plant];
    if (!p || !slot.sown) continue;
    const tl = tlOf(slot, p);
    const base = p.cut === 'fruit' && p.flower && !slot.firstHarvest ? p.flower - p.trueLeaves : p.harvest - p.trueLeaves;
    if (base < 5) continue;
    let r = null, exact = false;
    if (slot.firstHarvest || slot.ready) { r = diffDays(slot.firstHarvest || slot.ready, tl) / base; exact = true; }
    else if (p.flower && slot.flowers) { r = diffDays(slot.flowers, tl) / base; exact = true; }
    // Only a press after the packet time says anything about speed.
    else if (slot.notReady && diffDays(slot.notReady, tl) >= base) r = diffDays(addDays(slot.notReady, 7), tl) / base;
    if (r != null && isFinite(r)) obs.push({ id, pid: p.id, plant: p.name, r: Math.min(5, Math.max(0.5, r)), exact });
  }
  const gsRatio = id => {
    const p = plants[id], h = gsDays(state, id);
    if (!p || !h || p.cut === 'fruit') return null;
    const r = (h - p.trueLeaves) / (p.harvest - p.trueLeaves);
    return r >= 0.6 && r <= 5 ? r : null;   // ignore medians that are clearly off (too few records, other growing method)
  };
  const cache = {};
  const parts = id => {
    const fam = familyOf(id), out = [{ r: start, w: 1, from: 'start' }], g = gsRatio(id);
    if (g) out.push({ r: g, w: 1, from: 'growstuff' });
    for (const o of obs) {
      const rel = o.pid === id ? 3 : fam != null && familyOf(o.pid) === fam ? 1.5 : 0.5;
      out.push({ r: o.r, w: rel * (o.exact ? 1 : 0.5), from: o.pid === id ? 'own' : rel > 1 ? 'family' : 'other' });
    }
    return out;
  };
  const forPlant = id => {
    if (manual || !plants[id]) return start;
    if (cache[id]) return cache[id];
    const ps = parts(id), f = Math.exp(ps.reduce((a, x) => a + x.w * Math.log(x.r), 0) / ps.reduce((a, x) => a + x.w, 0));
    return (cache[id] = Math.round(f * 100) / 100);
  };
  const all = obs.length ? Math.exp(obs.reduce((a, o) => a + Math.log(o.r), 0) / obs.length) : start;
  return { f: manual ? start : Math.round(all * 100) / 100, forPlant, parts, gsRatio, obs, start, manual, learned: !manual && obs.length > 0 };
}

export const STAGES = [
  ['germ', 'Germinating'], ['seedling', 'Seedling'], ['young', 'Young plant'],
  ['grow', 'Growing'], ['harvest', 'Ready to harvest'], ['end', 'Due for replacing'],
];
export const STAGE_LABEL = Object.fromEntries(STAGES);
function predictedStage(slot, p, d, m) {
  if (d < m.S) return ['planned', m.S];
  if (m.end && d >= m.end) return ['end', m.end];
  // No sprouts recorded: stay at germinating instead of guessing, until you confirm a stage.
  if (p.start === 'seed' && !slot.sprouted && !slot.trueLeaves && !slot.rootsOut && !slot.firstHarvest && !slot.ready) return ['germ', m.S];
  if (d < m.tl) return ['seedling', m.sprout];
  if (d < m.ro) return ['young', m.tl];
  if (d < m.harvest) return ['grow', m.ro];
  return ['harvest', m.harvest];
}
// The stage you set yourself wins until the prediction has moved on to a later stage after that day.
export function stageOf(slot, p, d, f) {
  const m = milestones(slot, p, f);
  if (!m) return { key: 'empty', label: p ? 'Not planted yet' : 'Empty' };
  const [key, since] = predictedStage(slot, p, d, m);
  const man = (slot.log || []).filter(e => e.stage && e.date <= d).slice(-1)[0];
  if (key !== 'planned' && man && man.date >= since) return { key: man.stage, label: STAGE_LABEL[man.stage], manual: true };
  return { key, label: key === 'planned' ? 'Planned' : key === 'seedling' && p.start !== 'seed' ? 'Settling in' : key === 'germ' && d > m.sproutBy ? 'No sprouts yet' : STAGE_LABEL[key] };
}

const frac = f => ({ 0.25: 'a quarter', 0.5: 'half', 0.75: 'three quarters' }[f] || `${f * 100} %`);
export function doseText(s, strength) {
  if (!strength) return 'No fertilizer yet.';
  if (!s.fertDose) return `Use ${frac(strength)} of the dose on the bottle label.`;
  const perL = round(s.fertDose * strength, 2);
  const g = geo(s);
  const full = g.volumeMax ? ` A full tank (${round(g.volumeMax, 1)} L) takes ${round(perL * g.volumeMax, 1)} ml.` : '';
  return `${perL} ml per litre of water (${frac(strength)} of the label dose).${full}`;
}

export function buildSchedule(state, plants, today) {
  const s = state.settings, wt = waterTargets(s);
  const speed = growthSpeed(state, plants, today);
  const tasks = [], warnings = [];
  const add = t => tasks.push(t);
  const active = SLOT_IDS.map(id => ({ id, slot: state.slots[id], p: plants[state.slots[id]?.plant] }))
    .filter(x => x.p && x.slot.sown).map(x => ({ ...x, m: milestones(x.slot, x.p, speed.forPlant(x.p.id)) }));
  const end = addDays(today, HORIZON);
  if (!active.length) return { tasks, warnings, tank: null, speed };

  const firstSow = active.map(x => x.m.S).sort()[0];
  const batch = active.filter(x => x.p.start === 'seed' && !x.slot.saucer && diffDays(x.m.S, firstSow) <= 21);
  let lowerDate = batch.length ? batch.map(x => x.m.ro).sort().pop() : firstSow;
  if (diffDays(lowerDate, firstSow) > 42) lowerDate = addDays(firstSow, 42);
  const feeders = active.filter(x => x.p.start === 'seed' && x.p.harvest > 20);
  const earliest = (list, k, fallback) => (list.length ? list.map(x => x.m[k]).sort()[0] : fallback);
  let fertStart = earliest(feeders, 'tl', addDays(firstSow, 14));
  if (diffDays(fertStart, firstSow) < 10) fertStart = addDays(firstSow, 10);
  let fertHalf = earliest(feeders, 'ro', addDays(fertStart, 10));
  if (diffDays(fertHalf, fertStart) < 7) fertHalf = addDays(fertStart, 7);
  const strengthAt = d => (d < fertStart ? 0 : d < fertHalf ? 0.25 : 0.5);
  const modeAt = d => (d < lowerDate ? 'germ' : 'grow');
  const tank = { firstSow, lowerDate, fertStart, fertHalf, strengthAt, modeAt, inTank: state.tankStrength || 0 };

  for (const { id, slot, p, m } of active) {
    const S = m.S, name = short(p), tag = `${name} in ${id}`, key = `${id}:${S}`;
    const plug = p.start === 'seed';
    const L = layers(s, p);
    if (S >= today) {
      if (p.prep) add({ id: `${key}:prep`, date: addDays(S, -1), cat: 'care', slot: id, title: `Prepare ${name} seeds for ${id}`, detail: p.prep });
      const how = plug
        ? `Pebble bed ${L.base} mm, then the soaked plug (top ends up about ${L.free} mm below the rim). ${sowText(p)}. Lid on.`
        : `Pebble bed ${L.seat} mm, set the plant on it, fill pebbles around it to ${L.free} mm below the rim. ${sowText(p)}.`;
      add({ id: `${key}:sow`, date: S, cat: 'sow', slot: id, title: `${plug ? 'Sow' : 'Plant'} ${tag}`, detail: how });
    }
    if (plug && !slot.sprouted) {
      // A check every 2 days until sprouts are recorded. Missed checks do not pile up: only the latest past one stays.
      const noShow = addDays(m.sproutBy, 7), checks = [];
      for (let d = m.sproutFrom; d < noShow; d = addDays(d, 2)) checks.push(d);
      const past = checks.filter(d => d <= today), keep = new Set([...checks.filter(d => d > today), past[past.length - 1]].filter(Boolean));
      for (const d of checks) {
        if (!keep.has(d)) continue;
        const first = d === m.sproutFrom, late = d > m.sproutBy, day = diffDays(d, S);
        add({ id: `${key}:sprout:${d}`, date: d, cat: 'care', slot: id, observe: 'sprouted',
          title: first ? `Sprouts expected from today: ${tag}` : `Check for sprouts again: ${tag}`,
          detail: `Lift the lid and look (day ${day} since sowing). Green showing? Press "Yes, I saw it today" and take the lid off for good. Nothing yet? Tick this off: the next check comes in 2 days.${late ? ` This is later than the usual ${p.germ[1]} days, so also check that the plug touches the water and the tray is not too warm.` : ` Usually up by day ${p.germ[1]}.`}` });
      }
      add({ id: `${key}:noshow`, date: noShow, cat: 'sow', slot: id, title: `Nothing up yet? Re-sow ${tag}`, detail: 'Use a fresh plug. Check that the plug touches the water and that the seeds sit at the right depth.' });
    }
    if (plug && !slot.saucer && diffDays(S, firstSow) > 21 && S >= lowerDate) {
      warnings.push(`${tag} is sown into a tank that is already kept low. Start the plug in a saucer of water instead, or drip water on it daily until its roots reach the water.`);
      add({ id: `${key}:drip`, date: S, cat: 'water', slot: id, title: `Keep the new plug wet: ${tag}`, detail: 'The tank level now stays below the plugs. Drip water onto this plug daily with the syringe until roots grow out of it, or raise it in a saucer of water until then.' });
    }
    if (plug && p.keep < p.seeds[1]) {
      add({ id: `${key}:thin`, date: m.tl, cat: 'care', slot: id, observe: slot.trueLeaves ? null : 'trueLeaves', title: `Thin ${tag} to ${p.keep}`, detail: `When the first true leaves show, snip the weakest seedlings off at the base and keep the ${p.keep} strongest.${L.topDress ? ` Then fill ${L.topDress} mm of pebbles around the stems to keep light off the plug.` : ''}` });
    } else if (plug) {
      add({ id: `${key}:tl`, date: m.tl, cat: 'care', slot: id, observe: slot.trueLeaves ? null : 'trueLeaves', title: `First true leaves expected: ${tag}`, detail: `No thinning needed.${L.topDress ? ` Fill ${L.topDress} mm of pebbles around the stems to keep light off the plug.` : ''}` });
    }
    if (plug && !slot.rootsOut) add({ id: `${key}:roots`, date: m.ro, cat: 'care', slot: id, observe: 'rootsOut', title: `Roots out of the plug? ${tag}`, detail: 'Lift the basket and look underneath. White roots coming through the pebbles or the basket holes count. Record the date so the water and fertilizer plan can follow.' });
    if (m.shape) add({ id: `${key}:shape`, date: m.shape, cat: 'care', slot: id, title: `Shape ${tag} for the first time`, detail: 'When it has 3 to 4 pairs of true leaves, cut the top just above the second pair from the bottom.' });
    if (p.flower) {
      if (!slot.flowers) add({ id: `${key}:flower`, date: m.flower, cat: 'fruit', slot: id, observe: 'flowers', title: `First flowers expected: ${tag}`, detail: p.pollinate ? 'From now on, touch the centre of every open flower with a soft brush once a day. Record the date of the first flower.' : 'Record the date of the first flower.' });
    }
    if (!slot.firstHarvest) add({ id: `${key}:harvest:${m.harvest}`, date: m.harvest, cat: p.cut === 'fruit' ? 'fruit' : 'harvest', slot: id, observe: 'firstHarvest', notReady: true, title: `First ${p.cut === 'fruit' ? 'ripe fruit' : 'harvest'}${slot.notReady ? ' (check again)' : ''}: ${tag}`, detail: `${p.how} Is it big enough? Press "Harvested today" after cutting. Still too small? Press "Not ready yet": the plan moves it a week on and learns that plants grow slower here.` });
    if (m.end) {
      if (plug) add({ id: `${key}:pre`, date: addDays(m.end, -Math.min(14, p.germ[1] + 4)), cat: 'sow', slot: id, title: `Start a new ${name} plug for ${id}`, detail: `Sow a fresh plug and stand it in a saucer with 5 mm of water under cling film. It replaces the old plant in ${id} in about two weeks.` });
      add({ id: `${key}:end`, date: m.end, cat: 'sow', slot: id, title: `Replace ${tag}`, detail: plug ? 'Harvest what is left, lift out the old plug, rinse the pebbles and set in the new plug. Then record the new sowing date for this slot.' : 'Harvest what is left and plant a fresh one. Then record the new date for this slot.' });
    }
  }

  // Tank-wide tasks
  const g = geo(s);
  add({ id: `tank:${lowerDate}:lower`, date: lowerDate, cat: 'water', title: 'Lower the water level', detail: `Stop refilling to the top. From now on let the level fall to the MIN mark, then refill only to ${wt.grow.fill.text}. That leaves air between the plugs and the water.` });
  const wcStart = state.tankLastChange && state.tankLastChange > fertStart ? state.tankLastChange : fertStart;
  for (let d = addDays(wcStart, s.waterChangeDays); d <= end; d = addDays(d, s.waterChangeDays)) {
    const mode = modeAt(d), fill = mode === 'germ' ? wt.germ.fill : wt.grow.fill;
    const older = diffDays(d, firstSow) >= 70;
    add({ id: `tank:wc:${d}`, date: d, cat: 'water', waterChange: true, strength: strengthAt(d), title: 'Full water change', detail: `Lift the baskets out, pour the old water away, wipe the tank and refill to ${fill.text}. ${doseText(s, strengthAt(d))}${older ? ' Check the roots while the baskets are out and trim any that mat on the tank floor.' : ''}` });
  }
  // Water level checks are ordinary tasks, so the plan and the calendar always list the same things.
  if (s.topUpDays > 0) {
    const changeDays = new Set(tasks.filter(t => t.waterChange).map(t => t.date));
    let d = addDays(firstSow, s.topUpDays);
    if (d < today) d = addDays(d, Math.ceil(diffDays(today, d) / s.topUpDays) * s.topUpDays);
    for (; d <= end; d = addDays(d, s.topUpDays)) {
      if (changeDays.has(d)) continue;
      const w = wt[modeAt(d)];
      add({ id: `tank:check:${d}`, date: d, cat: 'water', waterCheck: true, strength: strengthAt(d), title: 'Check the water level', detail: `Look at the fill indicator. Top up when the level is ${w.low.at}, and fill to ${w.fill.text}. ${doseText(s, strengthAt(d))}` });
    }
  }
  // Weekly plant check on Mondays. A missed one stays open until the next Monday replaces it.
  { let d = firstSow; while (new Date(`${d}T12:00`).getDay() !== 1) d = addDays(d, 1);
    if (d < today) d = addDays(d, Math.floor(diffDays(today, d) / 7) * 7);
    for (; d <= end; d = addDays(d, 7)) add({ id: `tank:weekly:${d}`, date: d, cat: 'care', title: 'Weekly plant check', detail: 'Go through every plant in order: set the stage you see and note any problems. About two minutes. Your answers move the plan and teach it how fast your plants grow.' }); }
  const firstHarvest = active.map(x => x.m.harvest).sort()[0];
  for (let d = addDays(firstHarvest, 7); d <= end; d = addDays(d, 7)) {
    const ready = active.filter(x => d >= x.m.harvest && (!x.m.end || d < x.m.end));
    if (!ready.length) continue;
    const names = [...new Set(ready.map(x => short(x.p)))];
    add({ id: `tank:hv:${d}`, date: d, cat: 'harvest', title: `Weekly harvest: ${names.join(', ')}`, detail: 'Take up to a third of each plant. Pinch off flower buds on basil and herbs.' });
  }
  // Every task except the water check gets a context-specific yes / no answer instead of a tick box.
  const ASK = [
    [/:prep$/, ['Done', 'done'], ['Skip', 'done']],
    [/:sow$/, ['Sown today', 'sown'], ['Not today', 'shiftsow']],
    [/:sprout:/, ['Yes, sprouted', 'observe:sprouted'], ['Not yet', 'done']],
    [/:noshow$/, ['Re-sown today', 'resow'], ['Wait longer', 'snooze:3']],
    [/:drip$/, ['Done', 'done'], null],
    [/:thin$/, ['Thinned', 'observe:trueLeaves'], ['No true leaves yet', 'snooze:2']],
    [/:tl$/, ['Yes, true leaves', 'observe:trueLeaves'], ['Not yet', 'snooze:2']],
    [/:roots$/, ['Yes, roots out', 'observe:rootsOut'], ['Not yet', 'snooze:2']],
    [/:shape$/, ['Shaped', 'done'], ['Too small yet', 'snooze:3']],
    [/:flower$/, ['Yes, flowering', 'observe:flowers'], ['Not yet', 'snooze:3']],
    [/:harvest:/, ['Harvested today', 'observe:firstHarvest'], ['Not ready yet', 'notready']],
    [/:pre$/, ['Started the new plug', 'done'], ['Later', 'snooze:2']],
    [/:end$/, ['Replaced today', 'resow'], ['Not yet', 'snooze:7']],
    [/^tank:.*:lower$/, ['Done', 'done'], null],
    [/^tank:wc:/, ['Changed the water', 'waterchange'], ['Not today', 'snooze:2']],
    [/^tank:hv:/, ['Harvested', 'done'], ['Skipped', 'done']],
    [/^tank:weekly:/, ['Start the check', 'weekly'], ['Skip this week', 'done']],
  ];
  const snooze = state.snooze || {};
  for (const t of tasks) {
    const rule = ASK.find(([re]) => re.test(t.id));
    if (rule) t.ask = { yes: { label: rule[1][0], act: rule[1][1] }, no: rule[2] ? { label: rule[2][0], act: rule[2][1] } : null };
    if (snooze[t.id] && snooze[t.id] > t.date) { t.date = snooze[t.id]; t.snoozed = true; }
  }
  const from = addDays(today, -21);
  const out = tasks.filter(t => t.date >= from && t.date <= end).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { tasks: out, warnings, tank, speed };
}
