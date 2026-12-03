// Growstuff (growstuff.org) is an open-data site where gardeners record when they planted and harvested.
// We use its median days from planting to first harvest as a second opinion for each plant.
// A snapshot is bundled so the plan works offline and on GitHub; the browser refreshes it monthly.
export const GS_NAME = {
  basil: 'basil', 'bush-basil': 'basil', 'thai-basil': 'Thai basil', parsley: 'flat leaf parsley', 'curly-parsley': 'curly parsley',
  coriander: 'coriander', chives: 'chives', dill: 'dill', mint: 'mint', oregano: 'oregano', thyme: 'thyme', sage: 'sage', rosemary: 'rosemary',
  'leaf-celery': 'celery', watercress: 'watercress', lettuce: 'lettuce', 'mini-romaine': 'romaine lettuce', butterhead: 'butterhead lettuce',
  rocket: 'rocket', 'pak-choi': 'bok choy', kale: 'kale', chard: 'Swiss chard', spinach: 'spinach', 'lambs-lettuce': 'corn salad',
  sorrel: 'sorrel', 'spring-onion': 'spring onion', 'micro-tomato': 'cherry tomato', nasturtium: 'nasturtium',
  // not mapped on purpose: root ends, garlic greens (Growstuff counts bulbs) and plants without harvest data there
};
// median days to first harvest, fetched 3 Dec 2026
export const GS_SNAPSHOT = {
  basil: 56, 'bush-basil': 56, 'thai-basil': 145, parsley: 101, 'curly-parsley': 9, coriander: 61, chives: 51, dill: 44, mint: 54,
  oregano: 54, thyme: 132, sage: 171, rosemary: 419, 'leaf-celery': 92, watercress: 53, lettuce: 40, 'mini-romaine': 58,
  butterhead: 62, rocket: 78, 'pak-choi': 109, kale: 43, chard: 66, spinach: 70, 'lambs-lettuce': 185, sorrel: 95,
  'spring-onion': 152, 'micro-tomato': 78, nasturtium: 89,
};
export const gsDays = (state, id) => state.growstuff?.[id]?.h ?? GS_SNAPSHOT[id] ?? null;

export async function fetchGrowstuff(id, fetchFn = fetch) {
  const name = GS_NAME[id];
  if (!name) return null;
  const r = await fetchFn(`https://www.growstuff.org/api/v1/crops?filter[name]=${encodeURIComponent(name)}`, { headers: { Accept: 'application/vnd.api+json' } });
  if (!r.ok) return null;
  const a = ((await r.json()).data || [])[0]?.attributes;
  return a && a['median-days-to-first-harvest'] ? { h: a['median-days-to-first-harvest'] } : null;
}
