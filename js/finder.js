// Route finder: direct routes and routes with one transfer. Works in the browser and in Node (for tests).
(function (root) {
  const norm = (s) => String(s || '').trim().toLowerCase();
  const idx = (route, name) => route.stops.findIndex((s) => norm(s.name) === norm(name));

  function makeLeg(route, a, b) {
    const n = route.stops.length;
    const frac = n > 1 ? Math.abs(a - b) / (n - 1) : 1;
    const slice = route.stops.slice(Math.min(a, b), Math.max(a, b) + 1);
    return {
      route,
      from: route.stops[a],
      to: route.stops[b],
      minutes: Math.max(1, Math.round(route.minutes * frac)),
      fare: Number(route.fare),
      stops: a <= b ? slice : slice.reverse(),
    };
  }

  function finish(legs) {
    const modes = [];
    legs.forEach((l) => { if (!modes.includes(l.route.mode)) modes.push(l.route.mode); });
    const steps = [];
    legs.forEach((l, i) => {
      steps.push(`Ride the ${l.route.mode}${l.route.code ? ' (' + l.route.code + ')' : ''} from ${l.from.name} to ${l.to.name}`);
      if (i < legs.length - 1) steps.push(`Transfer at ${l.to.name}`);
    });
    steps.push(`Get off at ${legs[legs.length - 1].to.name}`);
    return {
      legs,
      modes,
      fare: legs.reduce((t, l) => t + l.fare, 0),
      minutes: legs.reduce((t, l) => t + l.minutes, 0),
      transfers: legs.length - 1,
      steps,
      key: legs[0].from.name + '|' + legs[legs.length - 1].to.name + '|' + legs.map((l) => l.route.id).join('+'),
      label: legs[0].from.name + ' \u2192 ' + legs[legs.length - 1].to.name,
    };
  }

  function findOptions(routes, origin, dest) {
    if (!norm(origin) || !norm(dest) || norm(origin) === norm(dest)) return [];
    const direct = [];
    routes.forEach((r) => {
      const i = idx(r, origin), j = idx(r, dest);
      if (i >= 0 && j >= 0 && i !== j) direct.push(finish([makeLeg(r, i, j)]));
    });

    // One transfer: ride A from origin, change at a shared stop, ride B to destination.
    // Skip routes that already cover both places by themselves.
    const transfers = [];
    routes.forEach((A) => {
      const i = idx(A, origin);
      if (i < 0 || idx(A, dest) >= 0) return;
      routes.forEach((B) => {
        if (B === A) return;
        const j = idx(B, dest);
        if (j < 0 || idx(B, origin) >= 0) return;
        let best = null;
        A.stops.forEach((s, k) => {
          const t = idx(B, s.name);
          if (k === i || t < 0 || t === j) return;
          const opt = finish([makeLeg(A, i, k), makeLeg(B, t, j)]);
          if (!best || opt.minutes < best.minutes) best = opt;
        });
        if (best) transfers.push(best);
      });
    });

    direct.sort((a, b) => a.minutes - b.minutes);
    transfers.sort((a, b) => a.minutes - b.minutes);
    const out = direct.concat(transfers.slice(0, 2));
    out.sort((a, b) => a.minutes - b.minutes);
    out.forEach((o, n) => {
      o.tags = [];
      if (n === 0) o.tags.push('Fastest');
      o.modes.forEach((m) => o.tags.push(m));
      if (o.transfers) o.tags.push(o.transfers + ' transfer');
      o.summary = o.modes.join(' + ');
    });
    return out;
  }

  function allStops(routes) {
    const seen = new Map();
    routes.forEach((r) => r.stops.forEach((s) => { if (!seen.has(norm(s.name))) seen.set(norm(s.name), s); }));
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  const api = { findOptions, allStops, norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Finder = api;
})(typeof window !== 'undefined' ? window : globalThis);
