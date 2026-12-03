# Per-plant learning of stage durations (design)

## Intent
Every plant grown teaches the site how that plant behaves in this tray. A new basil sown months later starts from what earlier basils did, and each further plant makes the estimate more accurate. Today only one stretch (true leaves to harvest) learns, as a factor on the packet time, and resowing a slot erases what was learned.

## Goals
- Learn each stage duration per plant: sowing to sprouts, sprouts to true leaves, true leaves to first harvest, harvest life.
- Keep what was learned across resowing, slot changes and plant swaps.
- Show the uncertainty as a date range that narrows with more results.

## Non-goals / anti-goals
- No AI or external advice service (parked).
- Must not make predictions jumpy: a single odd result should not swing dates wildly.
- Must not lose existing data; manual mode keeps working.

## Approaches considered
1. Store learned parameters per plant (mean, variance). Small, but an algorithm change cannot be replayed on old data.
2. **Store raw results per plant in an append-only log and compute the model from it (picked).** Recomputable, traceable, cheap at this data size.
3. Keep the factor model and only persist factors across resowing. Simple, but sprouting and true leaves still never learn.

## Design
- `state.learn[plantId]` = list of `{ stage: 'sprout'|'leaves'|'harvest'|'life', days, kind: 'exact'|'min', date, slot }`. Entries are written when the user records an event (sprouts yes/no, true leaves, first harvest or ready, not ready yet, weekly check stage, end seen). Never deleted by resowing.
- Model per plant and stage: normal on log(days). Prior mean from the packet time (harvest stage: packet blended with the Growstuff median and the start factor), pulled toward the learned ratio of related plants (same family), then other plants. Prior sd about 0.35 in log space. Exact results update by the conjugate normal rule with observation sd about 0.2; recent results are not weighted differently. A minimum ("not yet on day X") only counts if it is beyond the current estimate, and then as half an observation at that day.
- Output: median days plus an 80% range per stage; milestones use the median, the UI shows the range.
- Migration: on load, results already in the slots are copied into the log once (marked by a flag).
- Settings: table per plant with each stage's learned days, range and result count; Growstuff credit kept.
- Manual mode: packet times times the fixed factor, as now.

## Left to the builder
Exact sd values, how ranges are worded in each view, test layout.
