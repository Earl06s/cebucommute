/* CebuCommute - static single-page app (runs on GitHub Pages).
   Backend: Supabase (accounts + database). Map: Leaflet + OpenStreetMap. */
(function () {
  'use strict';

  // ---------- Setup ----------
  const cfg = window.CEBUCOMMUTE_CONFIG || {};
  const configured = !!cfg.SUPABASE_URL && !!cfg.SUPABASE_ANON_KEY &&
    !/YOUR_/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY);
  const sb = configured && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  const REPORT_KINDS = ['Route changed', 'Stop moved', 'Fare changed', 'Route no longer runs', 'Other'];
  const MODES = ['Modern PUV', 'Traditional jeepney', 'Bus'];
  const CEBU = [10.3157, 123.8854];

  const S = {
    user: null, role: 'user', authReady: !sb,
    routes: window.SEED_ROUTES || [], usingSeed: true,
    saved: [], reports: [],
    from: 'Colon', to: 'IT Park', options: [], searched: false, sel: 0,
    adminTab: 'routes', editing: null,
    flash: null,
  };

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const go = (path) => { location.hash = '#/' + path; };
  const setFlash = (msg, kind) => { S.flash = { msg, kind: kind || 'info' }; };
  const isAdmin = () => S.role === 'admin';
  const fmtDate = (d) => new Date(d).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });

  let currentMaps = [];
  function destroyMaps() { currentMaps.forEach((m) => m.remove()); currentMaps = []; }
  function makeMap(id) {
    const map = L.map(id, { zoomControl: true }).setView(CEBU, 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    currentMaps.push(map);
    return map;
  }

  // ---------- Data ----------
  async function loadRoutes() {
    if (!sb) return;
    const { data, error } = await sb.from('routes').select('*').order('name');
    if (error) { console.error(error); return; }
    S.routes = data; S.usingSeed = false;
  }
  async function loadProfile() {
    const { data } = await sb.from('profiles').select('role').eq('id', S.user.id).maybeSingle();
    S.role = data && data.role === 'admin' ? 'admin' : 'user';
  }
  async function loadSaved() {
    const { data } = await sb.from('saved_routes').select('*').order('created_at', { ascending: false });
    S.saved = data || [];
  }
  async function loadReports() {
    const { data, error } = await sb.from('reports').select('*, profiles(email)').order('created_at', { ascending: false });
    if (error) { setFlash(error.message, 'error'); return; }
    S.reports = data || [];
  }

  // ---------- Layout ----------
  function shell(route, content) {
    const noNav = ['welcome', 'login', 'register'].includes(route);
    const action = route === 'welcome' ? '' :
      route === 'login' || route === 'register'
        ? `<a class="back" href="#/${route === 'login' ? '' : 'login'}">&larr; Back</a>`
        : S.user
          ? '<button class="btn btn-outline btn-sm" id="logout">Log out</button>'
          : '<a class="btn btn-outline btn-sm" href="#/login">Log in</a>';
    const tab = (r, label) => `<a class="tab ${route === r ? 'active' : ''}" href="#/${r}">${label}</a>`;
    const nav = noNav ? '' : `<nav class="tabs" aria-label="Main">
        ${tab('plan', 'Plan a trip')}
        ${S.user ? tab('saved', 'Saved routes') + tab('report', 'Report a change') : ''}
        ${isAdmin() ? tab('admin', 'Admin') : ''}
      </nav>`;
    const flash = S.flash ? `<div class="flash flash-${esc(S.flash.kind)}" role="status">${esc(S.flash.msg)}</div>` : '';
    S.flash = null;
    return `<header class="header">
        <div class="logo-row"><a class="logo" href="#/">Cebu<span>Commute</span></a>${action}</div>${nav}
      </header>
      <main class="content">${flash}${content}</main>`;
  }

  // ---------- Views ----------
  function viewWelcome() {
    return { html: `<div class="welcome"><div>
      <p class="eyebrow">Welcome</p>
      <h1>Commute Cebu, one clear route at a time.</h1>
      <p class="lead">Search routes right away. Logging in is optional. You only need it to save routes or report a change.</p>
      <section class="card perks">
        <p class="label">Without login</p><p class="check">Plan a trip and search routes on the Cebu map</p><hr>
        <p class="label">With login</p><p class="check">Everything above</p>
        <p class="check">Save your favorite routes</p><p class="check">Report a route change</p>
      </section></div>
      <div class="actions">
        <a class="btn btn-primary" href="#/login">Login (optional)</a>
        <a class="btn btn-outline" href="#/plan">Go to dashboard</a>
      </div></div>` };
  }

  function notConfiguredNotice() {
    return sb ? '' : `<div class="notice notice-warn"><p>Accounts are not connected yet. Planning works with sample routes. See README.md to connect Supabase.</p></div>`;
  }

  function viewLogin() {
    return {
      html: `<h1 class="h2">Log in</h1>
      <p class="lead">Log in to save routes and report route changes. You can skip this and still plan a trip.</p>
      ${notConfiguredNotice()}
      <form class="card form" id="auth-form">
        <label class="label" for="email">Email</label>
        <input id="email" type="email" placeholder="you@example.com" autocomplete="email" required>
        <label class="label" for="password">Password</label>
        <input id="password" type="password" placeholder="••••••••" autocomplete="current-password" required>
        <button class="btn btn-primary" type="submit">Log in</button>
      </form>
      <div class="alt"><a class="btn btn-outline" href="#/plan">Continue without logging in</a>
        <p class="center small">No account yet? <a href="#/register"><strong>Create one</strong></a></p></div>`,
      mount() {
        $('#auth-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!sb) { setFlash('Accounts are not connected yet. See README.md.', 'error'); return render(); }
          const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
          if (error) { setFlash('Email or password is incorrect.', 'error'); return render(); }
          go('plan');
        });
      },
    };
  }

  function viewRegister() {
    return {
      html: `<h1 class="h2">Create account</h1>
      <p class="lead">An account lets you save routes and report route changes.</p>
      ${notConfiguredNotice()}
      <form class="card form" id="auth-form">
        <label class="label" for="email">Email</label>
        <input id="email" type="email" placeholder="you@example.com" autocomplete="email" required>
        <label class="label" for="password">Password</label>
        <input id="password" type="password" placeholder="At least 8 characters" minlength="8" autocomplete="new-password" required>
        <button class="btn btn-primary" type="submit">Create account</button>
      </form>
      <div class="alt"><a class="btn btn-outline" href="#/plan">Continue without logging in</a></div>`,
      mount() {
        $('#auth-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!sb) { setFlash('Accounts are not connected yet. See README.md.', 'error'); return render(); }
          const password = $('#password').value;
          if (password.length < 8) { setFlash('Use a password with at least 8 characters.', 'error'); return render(); }
          const { data, error } = await sb.auth.signUp({ email: $('#email').value.trim(), password });
          if (error) { setFlash(error.message, 'error'); return render(); }
          if (data.session) return go('plan');
          setFlash('Account created. Check your email to confirm it, then log in.', 'success');
          go('login');
        });
      },
    };
  }

  // ----- Plan a trip -----
  let drawToken = 0;
  const roadCache = {};
  async function roadPath(stops) {
    const coords = stops.map((s) => s.lng + ',' + s.lat).join(';');
    if (roadCache[coords]) return roadCache[coords];
    try {
      const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + coords + '?overview=full&geometries=geojson');
      const j = await r.json();
      if (j.code === 'Ok' && j.routes && j.routes[0]) {
        roadCache[coords] = j.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]);
        return roadCache[coords];
      }
    } catch (e) { /* fall back to straight lines */ }
    return null;
  }

  function dot(ll, style, tip) {
    const m = L.circleMarker(ll, Object.assign({ weight: 3 }, style));
    if (tip) m.bindTooltip(tip, { className: 'stop-tip', direction: 'top' });
    return m;
  }

  function resultCard(o, i) {
    const isSaved = S.saved.some((s) => s.route_key === o.key);
    const star = S.user
      ? `<button class="star" data-star="${i}" aria-pressed="${isSaved}" aria-label="${isSaved ? 'Remove from saved routes' : 'Save route'}">${isSaved ? '★' : '☆'}</button>` : '';
    const tags = o.tags.map((t) => `<span class="tag ${t === 'Fastest' || t === 'Modern PUV' ? 'tag-green' : 'tag-orange'}">${esc(t)}</span>`).join('');
    return `<article class="route-card ${i === 0 ? 'best' : ''} ${i === S.sel ? 'sel' : ''}" data-card="${i}">
      <div class="tags-row"><div class="tags">${tags}</div>${star}</div>
      <div class="stats"><div><strong>₱${esc(o.fare)}</strong><span>est. fare</span></div>
        <div><strong>${esc(o.minutes)} min</strong><span>est. time</span></div></div>
      <ol class="steps">${o.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></article>`;
  }

  function viewPlan() {
    const stops = Finder.allStops(S.routes);
    return {
      html: `<h1 class="h1">The route exists.<br>Now the guidance does too.</h1>
      <p class="lead">Enter where you’re starting and where you’re going, or tap stops on the map.</p>
      ${S.user ? '' : `<div class="notice"><p>You’re browsing as a guest. Log in to save routes and report route changes.</p><a class="btn btn-dark btn-sm" href="#/login">Log in</a></div>`}
      ${S.usingSeed && sb ? '<div class="notice notice-warn"><p>Could not load routes from the database. Showing sample routes.</p></div>' : ''}
      ${notConfiguredNotice()}
      <section class="card planner">
        <form id="trip-form">
          <label class="label" for="from">From</label>
          <input id="from" value="${esc(S.from)}" list="places" autocomplete="off" required>
          <button type="button" class="btn btn-outline btn-xs" id="swap">&#8645; Swap</button>
          <label class="label" for="to">To</label>
          <input id="to" value="${esc(S.to)}" list="places" autocomplete="off" required>
          <datalist id="places">${stops.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>
          <button class="btn btn-primary" type="submit">Find routes</button>
        </form>
        <div class="mapcard">
          <div id="map" class="leaflet-map"></div>
          <p class="hint">Tap a stop on the map to fill in From, then To. Orange line = your ride. Map data © OpenStreetMap contributors.</p>
        </div>
        <p class="empty" id="empty" hidden></p>
        <div class="results" id="results"></div>
      </section>`,
      mount() {
        const map = makeMap('map');
        const stopLayer = L.layerGroup().addTo(map);
        const optLayer = L.layerGroup().addTo(map);
        const fromEl = $('#from'), toEl = $('#to');
        const allPts = [];

        stops.forEach((s) => {
          allPts.push([s.lat, s.lng]);
          dot([s.lat, s.lng], { radius: 6, color: '#5d6675', fillColor: '#fff', fillOpacity: 1 }, s.name)
            .on('click', () => {
              if (!fromEl.value.trim()) fromEl.value = s.name;
              else if (!toEl.value.trim()) toEl.value = s.name;
              else { fromEl.value = s.name; toEl.value = ''; }
              if (fromEl.value.trim() && toEl.value.trim()) runSearch();
            }).addTo(stopLayer);
        });
        if (allPts.length) map.fitBounds(allPts, { padding: [30, 30] });

        function draw(opt) {
          const token = ++drawToken;
          optLayer.clearLayers();
          const colors = ['#f26b3a', '#0f1b2d'];
          const bounds = [];
          opt.legs.forEach((leg, i) => {
            const pts = leg.stops.map((s) => [s.lat, s.lng]);
            bounds.push.apply(bounds, pts);
            const line = L.polyline(pts, { color: colors[i % 2], weight: 3, opacity: 0.6, dashArray: '4 6' }).addTo(optLayer);
            roadPath(leg.stops).then((p) => {
              if (!p || token !== drawToken) return;
              optLayer.removeLayer(line);
              L.polyline(p, { color: colors[i % 2], weight: 5, opacity: 0.9, lineCap: 'round' }).addTo(optLayer);
            });
          });
          const first = opt.legs[0].from, last = opt.legs[opt.legs.length - 1].to;
          opt.legs.slice(0, -1).forEach((l) => dot([l.to.lat, l.to.lng], { radius: 7, color: '#1f8a5f', fillColor: '#fff', fillOpacity: 1 }, 'Transfer: ' + l.to.name).addTo(optLayer));
          dot([first.lat, first.lng], { radius: 9, color: '#1f8a5f', fillColor: '#1f8a5f', fillOpacity: 1 }, first.name).addTo(optLayer);
          dot([last.lat, last.lng], { radius: 8, color: '#0f1b2d', fillColor: '#0f1b2d', fillOpacity: 1 }, last.name).addTo(optLayer);
          map.fitBounds(bounds, { padding: [30, 30] });
        }

        function renderResults() {
          $('#results').innerHTML = S.options.map(resultCard).join('');
          const empty = $('#empty');
          if (S.searched && !S.options.length) {
            empty.hidden = false;
            empty.innerHTML = `No route for <strong>${esc(S.from)}</strong> to <strong>${esc(S.to)}</strong> yet. Pick stops from the suggestions or tap them on the map.`;
          } else empty.hidden = true;
        }

        function select(i) {
          S.sel = i;
          document.querySelectorAll('.route-card').forEach((c) => c.classList.toggle('sel', Number(c.dataset.card) === i));
          if (S.options[i]) draw(S.options[i]);
        }

        function runSearch() {
          S.from = fromEl.value.trim(); S.to = toEl.value.trim();
          S.options = Finder.findOptions(S.routes, S.from, S.to);
          S.searched = true; S.sel = 0;
          renderResults();
          if (S.options.length) select(0);
          else { optLayer.clearLayers(); if (allPts.length) map.fitBounds(allPts, { padding: [30, 30] }); }
        }

        $('#trip-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
        $('#swap').addEventListener('click', () => { const t = fromEl.value; fromEl.value = toEl.value; toEl.value = t; });

        $('#results').addEventListener('click', async (e) => {
          const star = e.target.closest('[data-star]');
          if (star) {
            e.stopPropagation();
            const o = S.options[Number(star.dataset.star)];
            const existing = S.saved.find((s) => s.route_key === o.key);
            if (existing) await sb.from('saved_routes').delete().eq('id', existing.id);
            else await sb.from('saved_routes').insert({ route_key: o.key, label: o.label, detail: `${o.summary} · ₱${o.fare} · ${o.minutes} min` });
            await loadSaved();
            renderResults();
            return;
          }
          const card = e.target.closest('[data-card]');
          if (card) select(Number(card.dataset.card));
        });

        // Run the starting search so the page opens with a result.
        runSearch();
      },
    };
  }

  // ----- Saved routes -----
  function viewSaved() {
    const items = S.saved.map((r) => `<div class="saved-item">
        <a href="#/plan" data-open="${esc(r.route_key)}" style="text-decoration:none"><strong>${esc(r.label)}</strong><span>${esc(r.detail)}</span></a>
        <button class="star on" data-remove="${esc(r.id)}" aria-label="Remove ${esc(r.label)} from saved routes">★</button></div>`).join('');
    return {
      html: `<h1 class="h2">Saved routes</h1><p class="lead">Your favorite trips, one tap away.</p>
      <section class="card saved-list">${items || '<p class="empty">No saved routes yet. Tap the star on a route in <a href="#/plan"><strong>Plan a trip</strong></a> to keep it here.</p>'}</section>`,
      mount() {
        $('.saved-list').addEventListener('click', async (e) => {
          const rm = e.target.closest('[data-remove]');
          if (rm) { await sb.from('saved_routes').delete().eq('id', rm.dataset.remove); await loadSaved(); return render(); }
          const open = e.target.closest('[data-open]');
          if (open) { const p = open.dataset.open.split('|'); S.from = p[0]; S.to = p[1]; }
        });
      },
    };
  }

  // ----- Report a change -----
  function viewReport() {
    return {
      html: `<h1 class="h2">Report a change</h1><p class="lead">Help keep route information current.</p>
      <form class="card form" id="report-form">
        <label class="label" for="area">Route or area</label>
        <input id="area" placeholder="e.g. Colon to IT Park" maxlength="200" required>
        <label class="label" for="kind">What changed?</label>
        <select id="kind" required>${REPORT_KINDS.map((k) => `<option>${esc(k)}</option>`).join('')}</select>
        <label class="label" for="details">Details</label>
        <textarea id="details" rows="4" maxlength="2000" placeholder="Describe what you noticed"></textarea>
        <button class="btn btn-primary" type="submit">Submit report</button>
      </form>`,
      mount() {
        $('#report-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const area = $('#area').value.trim();
          if (!area) { setFlash('Add the route or area and choose what changed.', 'error'); return render(); }
          const { error } = await sb.from('reports').insert({ area, kind: $('#kind').value, details: $('#details').value.trim() });
          setFlash(error ? 'Could not send the report: ' + error.message : 'Report submitted. Thank you for keeping routes current.', error ? 'error' : 'success');
          render();
        });
      },
    };
  }

  // ----- Admin -----
  function viewAdmin() {
    const sub = (id, label) => `<button class="tab ${S.adminTab === id ? 'active' : ''}" data-tab="${id}" style="border:0;cursor:pointer;font-family:inherit;background:${S.adminTab === id ? '' : 'transparent'}">${label}</button>`;
    const tabs = `<div class="subtabs">${sub('routes', 'Routes')}${sub('reports', 'Reports' + (S.reports.filter((r) => r.status === 'new').length ? ' (' + S.reports.filter((r) => r.status === 'new').length + ')' : ''))}</div>`;
    if (S.adminTab === 'edit') return viewRouteEditor();

    let body;
    if (S.adminTab === 'reports') {
      body = S.reports.length ? `<div class="list">${S.reports.map((r) => `<div class="item">
        <div class="row row-top"><strong>${esc(r.area)}</strong><span class="badge ${esc(r.status)}">${esc(r.status)}</span></div>
        <p><strong>${esc(r.kind)}</strong></p>
        ${r.details ? `<p>${esc(r.details)}</p>` : ''}
        <p class="muted small">${esc(r.profiles ? r.profiles.email : 'unknown user')} · ${esc(fmtDate(r.created_at))}</p>
        <div class="btn-row">
          <button class="btn btn-outline btn-sm" data-toggle="${esc(r.id)}">${r.status === 'new' ? 'Mark resolved' : 'Reopen'}</button>
          <button class="btn btn-danger btn-sm" data-del-report="${esc(r.id)}">Delete</button></div></div>`).join('')}</div>`
        : '<p class="empty">No reports yet.</p>';
    } else {
      body = `<button class="btn btn-primary btn-sm" id="add-route">+ Add route</button>
        <div class="list">${S.routes.map((r) => `<div class="item">
          <div class="row row-top"><div><strong>${esc(r.name)}</strong>
          <p class="muted small">${esc(r.mode)} · ₱${esc(r.fare)} · ${esc(r.minutes)} min · ${r.stops.length} stops</p>
          <p class="muted small">${esc(r.stops.map((s) => s.name).join(' → '))}</p></div></div>
          <div class="btn-row"><button class="btn btn-outline btn-sm" data-edit="${esc(r.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-route="${esc(r.id)}">Delete</button></div></div>`).join('') || '<p class="empty">No routes yet.</p>'}</div>`;
    }
    return {
      html: `<h1 class="h2">Admin</h1><p class="lead">Manage routes and read user reports.</p>${tabs}${body}`,
      async mount() {
        document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', async () => {
          S.adminTab = b.dataset.tab; if (S.adminTab === 'reports') await loadReports(); render();
        }));
        const add = $('#add-route');
        if (add) add.addEventListener('click', () => {
          S.editing = { code: '', name: '', mode: MODES[0], fare: 13, minutes: 20, stops: [] }; S.adminTab = 'edit'; render();
        });
        const view = $('.content');
        view.addEventListener('click', async (e) => {
          const t = e.target.closest('button'); if (!t) return;
          if (t.dataset.edit) {
            const r = S.routes.find((x) => x.id === t.dataset.edit);
            S.editing = JSON.parse(JSON.stringify(r)); S.adminTab = 'edit'; render();
          } else if (t.dataset.delRoute) {
            if (!confirm('Delete this route? This cannot be undone.')) return;
            const { error } = await sb.from('routes').delete().eq('id', t.dataset.delRoute);
            setFlash(error ? error.message : 'Route deleted.', error ? 'error' : 'success');
            await loadRoutes(); render();
          } else if (t.dataset.toggle) {
            const r = S.reports.find((x) => x.id === t.dataset.toggle);
            await sb.from('reports').update({ status: r.status === 'new' ? 'resolved' : 'new' }).eq('id', r.id);
            await loadReports(); render();
          } else if (t.dataset.delReport) {
            if (!confirm('Delete this report?')) return;
            await sb.from('reports').delete().eq('id', t.dataset.delReport);
            await loadReports(); render();
          }
        });
      },
    };
  }

  function viewRouteEditor() {
    const r = S.editing;
    return {
      html: `<h1 class="h2">${r.id ? 'Edit route' : 'Add route'}</h1>
      <p class="lead">Click the map to add stops in the order the vehicle passes them.</p>
      <form class="card form" id="route-form">
        <label class="label" for="r-name">Route name</label>
        <input id="r-name" value="${esc(r.name)}" maxlength="120" placeholder="e.g. Colon – IT Park (Modern PUV)" required>
        <label class="label" for="r-code">Route code (optional)</label>
        <input id="r-code" value="${esc(r.code)}" maxlength="20" placeholder="e.g. 04L">
        <div class="grid2">
          <div><label class="label" for="r-mode">Vehicle</label>
            <select id="r-mode">${MODES.map((m) => `<option ${m === r.mode ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
          <div><label class="label" for="r-fare">Fare (₱)</label><input id="r-fare" type="number" min="0" step="0.5" value="${esc(r.fare)}" required></div>
        </div>
        <label class="label" for="r-min">Whole-route time (minutes)</label>
        <input id="r-min" type="number" min="1" step="1" value="${esc(r.minutes)}" required>
        <label class="label">Stops</label>
        <div id="edit-map" class="leaflet-map tall"></div>
        <div id="stop-list"></div>
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" type="submit">Save route</button>
          <button class="btn btn-outline btn-sm" type="button" id="cancel-edit">Cancel</button></div>
      </form>`,
      mount() {
        const stops = r.stops.map((s) => Object.assign({}, s));
        const map = makeMap('edit-map');
        const layer = L.layerGroup().addTo(map);

        function draw() {
          layer.clearLayers();
          const pts = stops.map((s) => [s.lat, s.lng]);
          if (pts.length > 1) L.polyline(pts, { color: '#f26b3a', weight: 4 }).addTo(layer);
          stops.forEach((s, i) => dot([s.lat, s.lng], { radius: 7, color: '#0f1b2d', fillColor: i === 0 ? '#1f8a5f' : '#f26b3a', fillOpacity: 1 }, (i + 1) + '. ' + s.name).addTo(layer));
        }
        function renderList() {
          $('#stop-list').innerHTML = stops.map((s, i) => `<div class="stop-row">
            <span class="num">${i + 1}</span>
            <input data-name="${i}" value="${esc(s.name)}" maxlength="80" aria-label="Stop ${i + 1} name">
            <button type="button" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button type="button" data-down="${i}" ${i === stops.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
            <button type="button" data-rm="${i}" aria-label="Remove stop">✕</button></div>`).join('')
            || '<p class="hint">No stops yet. Click the map to add the first one.</p>';
        }
        if (stops.length) map.fitBounds(stops.map((s) => [s.lat, s.lng]), { padding: [30, 30] });
        renderList(); draw();

        map.on('click', (e) => {
          stops.push({ name: 'Stop ' + (stops.length + 1), lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) });
          renderList(); draw();
          const inputs = document.querySelectorAll('[data-name]');
          if (inputs.length) { const last = inputs[inputs.length - 1]; last.focus(); last.select(); }
        });
        const list = $('#stop-list');
        list.addEventListener('input', (e) => { if (e.target.dataset.name != null) { stops[+e.target.dataset.name].name = e.target.value; draw(); } });
        list.addEventListener('click', (e) => {
          const b = e.target.closest('button'); if (!b) return;
          if (b.dataset.rm != null) stops.splice(+b.dataset.rm, 1);
          else if (b.dataset.up != null) { const i = +b.dataset.up; [stops[i - 1], stops[i]] = [stops[i], stops[i - 1]]; }
          else if (b.dataset.down != null) { const i = +b.dataset.down; [stops[i + 1], stops[i]] = [stops[i], stops[i + 1]]; }
          renderList(); draw();
        });
        $('#cancel-edit').addEventListener('click', () => { S.adminTab = 'routes'; S.editing = null; render(); });

        $('#route-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = {
            name: $('#r-name').value.trim(), code: $('#r-code').value.trim(), mode: $('#r-mode').value,
            fare: Number($('#r-fare').value), minutes: parseInt($('#r-min').value, 10),
            stops: stops.map((s) => ({ name: s.name.trim(), lat: s.lat, lng: s.lng })),
          };
          if (payload.stops.length < 2) return alert('Add at least 2 stops by clicking the map.');
          if (payload.stops.some((s) => !s.name)) return alert('Every stop needs a name.');
          if (!payload.name || !(payload.fare >= 0) || !(payload.minutes > 0)) return alert('Check the name, fare and time.');
          const q = r.id ? sb.from('routes').update(payload).eq('id', r.id) : sb.from('routes').insert(payload);
          const { error } = await q;
          if (error) return alert('Could not save: ' + error.message);
          setFlash('Route saved.', 'success');
          S.adminTab = 'routes'; S.editing = null;
          await loadRoutes(); render();
        });
      },
    };
  }

  // ---------- Router ----------
  const VIEWS = { welcome: viewWelcome, login: viewLogin, register: viewRegister, plan: viewPlan, saved: viewSaved, report: viewReport, admin: viewAdmin };

  async function render() {
    const app = $('#app');
    destroyMaps();
    let route = location.hash.replace(/^#\/?/, '') || 'welcome';
    if (!VIEWS[route]) route = 'welcome';

    if (!S.authReady) { app.innerHTML = '<p class="empty" style="padding:24px">Loading…</p>'; return; }
    if ((route === 'saved' || route === 'report') && !S.user) { setFlash('Log in to use this feature.', 'info'); return go('login'); }
    if (route === 'admin' && !isAdmin()) { setFlash('Admins only.', 'error'); return go(S.user ? 'plan' : 'login'); }
    if (route === 'admin' && S.adminTab === 'reports' && !S.reports.length) await loadReports();
    if (route !== 'admin') { S.adminTab = 'routes'; S.editing = null; }

    app.className = 'app' + (route === 'admin' ? ' wide' : '');
    const v = VIEWS[route]();
    app.innerHTML = shell(route, v.html);
    const lo = $('#logout');
    if (lo) lo.addEventListener('click', async () => { await sb.auth.signOut(); go(''); });
    if (v.mount) v.mount();
    window.scrollTo(0, 0);
  }

  // ---------- Start ----------
  window.addEventListener('hashchange', render);
  (async function init() {
    await loadRoutes();
    if (!sb) return render();
    // Do not call Supabase inside this callback directly (can deadlock); defer with setTimeout.
    sb.auth.onAuthStateChange((event, session) => {
      setTimeout(async () => {
        const prevId = S.user ? S.user.id : null;
        const newId = session ? session.user.id : null;
        if (S.authReady && prevId === newId) return; // token refresh etc.: do not re-render and wipe forms
        S.user = session ? session.user : null;
        if (S.user) { await loadProfile(); await loadSaved(); } else { S.role = 'user'; S.saved = []; S.reports = []; }
        S.authReady = true;
        render();
      }, 0);
    });
  })();
})();
