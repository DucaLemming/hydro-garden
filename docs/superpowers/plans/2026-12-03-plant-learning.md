# Per-plant learning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single growth factor with per-plant, per-stage durations learned from every recorded result, kept across replanting.

**Architecture:** A new module `js/learn.js` turns slot dates into results (`deriveRuns`), keeps finished runs in an append-only `state.learn` list (`syncLearn`) and computes a log-normal Bayesian estimate per plant and stage (`learnModel`). `milestones` takes that estimate instead of a factor. Every caller already passes `forPlant(p.id)`, so most callers keep their shape.

**Tech Stack:** Plain ES modules, Node test script `tests/run.mjs`, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-03-plant-learning-design.md`

## Global Constraints

- Stages: `sprout` (sown to sprouted, seed plants only), `leaves` (sprouted to true leaves), `harvest` (true leaves to first harvest; for fruit plants true leaves to flowering, ripening stays at packet `p.harvest - p.flower`), `life` (first harvest to end seen).
- Model works on log(days). Prior sd 0.35, observation sd 0.2. Range shown is 80% predictive (z = 1.2816, predictive sd = sqrt(posterior var + 0.2²)).
- A minimum ("not yet on day X") only counts when it is beyond the current median, then as half an observation at that value.
- Manual mode (`settings.growthMode === 'manual'`): packet spans times `settings.growthFactor`, as today.
- `state.learn` entries are never removed by resowing. Never use em dashes in user-facing copy.

## Review Focus

1. Changing a slot's plant after sowing (fixing a wrong choice): the old plant's entries for that run must vanish, not linger. Test in Task 1.
2. Clearing a date in the slot sheet (typo): the matching entry must disappear. Test in Task 1.
3. A plant with only minimums and no exact results (rocket not ready yet, twice): estimate moves later but never earlier. Test in Task 2.
4. Absurd input (first harvest before true leaves, 0 or negative days): ignored, never NaN dates. Test in Task 1.
5. Two devices: sync is whole-state last-write-wins, so current runs are always re-derived from slots at model time, never only from `state.learn`. Test in Task 2 (model with empty `state.learn` still uses current slot results).

---

### Task 1: Results log (`deriveRuns`, `syncLearn`)

**Files:**
- Create: `js/learn.js`
- Test: `tests/run.mjs` (new block before `console.log('ALL TESTS PASSED')`)

**Interfaces:**
- Produces: `deriveRuns(state, plants) -> Entry[]` where `Entry = { p: plantId, s: 'sprout'|'leaves'|'harvest'|'life', d: number (days, integer >= 1), min: boolean, at: 'YYYY-MM-DD', run: '<slot>@<sown>' }`.
- Produces: `syncLearn(state, plants) -> void`: removes every `state.learn` entry whose `run` matches a current slot run, then appends that run's fresh entries. Entries of other runs are untouched.
- Results per run: `sprout` exact from `sprouted`, min from `notYet.sprout`; `leaves` exact from `trueLeaves` (needs `sprouted`), min from `notYet.leaves`; `harvest` exact from `firstHarvest || ready` (fruit: `flowers`), min from `notReady` (measured from true leaves, recorded or estimated as `sprouted||sown+germMid` plus packet leaves span); `life` exact from `endSeen` (needs `firstHarvest`), min from `notYet.life`. Days <= 0 are dropped.

- [ ] **Step 1: Write the failing tests**

```js
import { deriveRuns, syncLearn } from '../js/learn.js';
{ const st = structuredClone(state); st.learn = [];
  st.slots.C3 = { ...st.slots.C3, plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-04', trueLeaves: '2026-11-12', firstHarvest: '2026-12-10', notYet: {} };
  const e = deriveRuns(st, pm).filter(x => x.run === 'C3@2026-11-01');
  assert.deepEqual(e.map(x => [x.s, x.d, x.min]).sort(), [['harvest', 28, false], ['leaves', 8, false], ['sprout', 3, false]]);
  syncLearn(st, pm); st.slots.C3 = { ...st.slots.C3, sown: '2026-12-11', sprouted: null, trueLeaves: null, firstHarvest: null };
  syncLearn(st, pm); assert.equal(st.learn.filter(x => x.run === 'C3@2026-11-01').length, 3, 'old run kept after resow');
  st.slots.C3.sown = '2026-11-01'; st.slots.C3.plant = 'lettuce'; syncLearn(st, pm);
  assert.ok(!st.learn.some(x => x.run === 'C3@2026-11-01' && x.p === 'rocket'), 'plant fix removes old plant entries');
  st.slots.C2 = { ...st.slots.C2, sown: '2026-11-01', trueLeaves: '2026-11-12', firstHarvest: '2026-11-10' };
  assert.ok(!deriveRuns(st, pm).some(x => x.run === 'C2@2026-11-01' && x.s === 'harvest'), 'harvest before leaves ignored'); }
```

- [ ] **Step 2: Run `node tests/run.mjs`.** Expected: FAIL, cannot find module `../js/learn.js`.
- [ ] **Step 3: Implement `deriveRuns` and `syncLearn` in `js/learn.js`.** Add `notYet: {}` to `emptySlot` in `js/store.js`.
- [ ] **Step 4: Run `node tests/run.mjs`.** Expected: the new block passes (older growth tests may still pass unchanged).
- [ ] **Step 5: Commit** `git add js/learn.js js/store.js tests/run.mjs && git commit -m "Results log per plant that survives resowing"`

### Task 2: The model (`learnModel`)

**Files:**
- Modify: `js/learn.js`
- Test: `tests/run.mjs`

**Interfaces:**
- Consumes: `deriveRuns`, `gsDays` and `GS_SNAPSHOT` from `js/growstuff.js`, `familyOf` from `js/plants.js`.
- Produces: `learnModel(state, plants) -> { forPlant(id) -> Est | number, stats(id) -> { [stage]: { d, lo, hi, n, prior } }, manual: boolean, start: number }`, `Est = { sprout, leaves, harvest, life }` each `{ d, lo, hi, n }` (days, rounded, `d >= 1`). In manual mode `forPlant` returns `settings.growthFactor`.
- Data used: stored `state.learn` entries whose `run` is not a current slot run, plus `deriveRuns` of current slots.

Algorithm (not determined by the signature):
```
packet: sprout = germMid; leaves = max(2, p.trueLeaves - germMid); harvest = (fruit ? p.flower : p.harvest) - p.trueLeaves; life = p.life - p.harvest
prior mu(stage) = log(packet)
  + harvest only: log of weighted geometric mean of start factor (w 1) and Growstuff ratio (w 1, kept only in [0.6, 5], not fruit)
  + pooling: residuals r = log(d) - log(packet of that entry's plant) over exact entries of OTHER plants in this stage;
    shift = sum(w r) / (sum(w) + 1), w = 0.5 same family, 0.15 otherwise
  + life only: plus (posterior harvest mu - harvest packet log), so slow growers live longer
posterior: conjugate normal with prior sd 0.35, obs sd 0.2 over this plant's exact entries;
  then minimums in ascending order: if log(min) > current mu, add at log(min) with half precision, update.
```

- [ ] **Step 1: Write the failing tests**

```js
import { learnModel } from '../js/learn.js';
{ const st = structuredClone(state); st.learn = []; const M0 = learnModel(st, pm);
  assert.equal(M0.forPlant('rocket').sprout.n, 0);
  const add = (p, s, d, min = false, run = 'X@' + Math.random()) => st.learn.push({ p, s, d, min, at: '2026-10-01', run });
  [40, 44].forEach(d => add('rocket', 'harvest', d));
  const M = learnModel(st, pm), r = M.forPlant('rocket').harvest;
  assert.ok(r.d >= 38 && r.d <= 46 && r.n === 2 && r.lo < r.d && r.hi > r.d, JSON.stringify(r));
  assert.ok(r.hi - r.lo < M0.forPlant('rocket').harvest.hi - M0.forPlant('rocket').harvest.lo, 'range narrows');
  const dp = Math.abs(M.forPlant('pak-choi').harvest.d - M0.forPlant('pak-choi').harvest.d), dl = Math.abs(M.forPlant('lettuce').harvest.d - M0.forPlant('lettuce').harvest.d);
  assert.ok(dp > dl, 'family learns more than unrelated plants');
  const st2 = structuredClone(state); st2.learn = []; const b = learnModel(st2, pm).forPlant('chives').harvest.d;
  st2.learn.push({ p: 'chives', s: 'harvest', d: b - 10, min: true, at: '2026-10-01', run: 'Y@1' });
  assert.equal(learnModel(st2, pm).forPlant('chives').harvest.d, b, 'early minimum ignored');
  st2.learn.push({ p: 'chives', s: 'harvest', d: b + 20, min: true, at: '2026-10-01', run: 'Y@2' });
  assert.ok(learnModel(st2, pm).forPlant('chives').harvest.d > b, 'late minimum pushes later');
  const st3 = structuredClone(state); st3.learn = []; st3.slots.C3 = { ...st3.slots.C3, plant: 'rocket', sown: '2026-11-01', sprouted: '2026-11-03' };
  assert.equal(learnModel(st3, pm).forPlant('rocket').sprout.n, 1, 'current slots count without stored log');
  st3.settings.growthMode = 'manual'; assert.equal(learnModel(st3, pm).forPlant('rocket'), st3.settings.growthFactor ?? DEFAULT_GROWTH); }
```

- [ ] **Step 2: Run `node tests/run.mjs`.** Expected: FAIL, `learnModel` is not exported.
- [ ] **Step 3: Implement `learnModel` in `js/learn.js`.**
- [ ] **Step 4: Run `node tests/run.mjs`.** Expected: new block passes.
- [ ] **Step 5: Commit** `git commit -am "Bayesian per-plant stage model with family pooling"`

### Task 3: Schedule uses the model

**Files:**
- Modify: `js/schedule.js` (`milestones`, remove `growthSpeed` and `tlOf`, `buildSchedule`), `js/app.js` (answer handler), `tools/calendar-sync.mjs` if it imports `growthSpeed`
- Test: `tests/run.mjs` (replace the old growth-factor tests)

**Interfaces:**
- Consumes: `learnModel`, `Est`.
- Produces: `milestones(slot, p, est: Est | number)`: a number keeps the old factor behaviour (manual). With `Est`: `sprout = sprouted || S + est.sprout.d`, `tl = trueLeaves || sprout + est.leaves.d`, `flower = flowers || tl + est.harvest.d` (fruit), `harvest = firstHarvest || ready || (fruit ? flower + (p.harvest - p.flower) : tl + est.harvest.d)`, notReady push kept, `end = endSeen || harvest + est.life.d`, `shape` scaled by `est.harvest.d / packet harvest span`. Adds `harvestFrom`, `harvestTo` (tl + lo, tl + hi; null once harvested).
- Produces: `plantDays(p, est) -> { tl, harvest, harvestLo, harvestHi, end }` in days since sowing, exported from `js/schedule.js`.
- Produces: `buildSchedule` returns `speed` = the `learnModel` result (same key, callers unchanged).
- Answer handler: a "not yet" style answer (`snooze:N` or `done` for `:sprout:`) on task ids ending `:sprout:*`/`:noshow` sets `slot.notYet.sprout = d`; `:tl`/`:thin` sets `notYet.leaves`; `:end` sets `notYet.life`.

- [ ] **Step 1: Replace the growth tests** with: schedule for the test garden builds with no NaN dates (`tasks.every(t => /^\d{4}-\d\d-\d\d$/.test(t.date))`); `milestones(slot, pm.basil, est).harvest === addDays(tl, est.harvest.d)` for a hand-built `est`; `milestones(slot, pm.basil, 1.8)` equals the old factor result; `plantDays(pm.basil, est).harvest === est.sprout.d + est.leaves.d + est.harvest.d`.
- [ ] **Step 2: Run `node tests/run.mjs`.** Expected: FAIL on `plantDays` import.
- [ ] **Step 3: Implement the schedule changes and the answer handler change.**
- [ ] **Step 4: Run `node tests/run.mjs` and `node --check` on every changed file.** Expected: all PASSED.
- [ ] **Step 5: Commit** `git commit -am "Schedule follows learned stage durations"`

### Task 4: Site and guide

**Files:**
- Modify: `js/app.js` (`speedNow`, `persist`, `hd`/`ld`, `growthCard`, slot sheet, plant page), `js/guide.js`, `README.md`

**Interfaces:**
- Consumes: `learnModel`, `syncLearn`, `plantDays`, `Est`.
- `persist()` calls `syncLearn(state, plants())` before `save`.
- `speedNow = () => learnModel(state, plants())`; `hd`/`ld` use `plantDays`.
- Settings "Growth speed" card: table per tray plant with columns Plant, Sprouting, True leaves, First harvest, Harvest life; each cell `day d (lo to hi), n results`; Growstuff credit line kept; manual mode text kept.
- Slot sheet and plant page: first harvest shown as a range until harvested ("about 28 Dec, likely 24 Dec to 3 Jan").
- Guide: replace the factor formulas at the three spots with `plantDays`.
- README "Growth model" section rewritten to describe the log, stages and model.

- [ ] **Step 1: Make the changes.**
- [ ] **Step 2: Run `node tests/run.mjs`.** Expected: all PASSED.
- [ ] **Step 3: Playwright check with `/tmp/real.json`:** load every view (today, tray, plan, guide, settings, plants/rocket, check flow), no page errors, settings table has one row per tray plant, `localStorage` state has `learn` with entries for the runs in the tray. Screenshot the growth card.
- [ ] **Step 4: Commit, push, run `gh workflow run calendar.yml -R DucaLemming/hydro-garden --ref main`, then confirm `calendar-status.json` on `garden-data` shows `"ok":true`.**
