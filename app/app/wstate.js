// The worker's state shared by its parts (worker.js and w*.js): the packs open (index, atlas), the ranges'
// rings, the booklets' summits, the outings as last matched, the settings, the access notes, the trip
// planner's known places. Set by worker.js (init, analyseAll), read everywhere.
export const W = {
  atlas: null, index: null, rings: null, badgePts: null, badgeFull: null, lastLive: [], lastSettings: {}, access: null,
  tripKnown: { found: new Set(), badges: new Set() }, tripPois: null,
};
