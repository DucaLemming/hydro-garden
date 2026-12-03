// Learns how long each plant takes in this tray, stage by stage, from every result you record.
// Results are kept per plant in state.learn and survive resowing, so a new basil starts from what earlier basils did.
import { addDays, diffDays } from './util.js';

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
