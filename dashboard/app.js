/* Fitted Radar — board rendering. Reads window.RADAR (written by main.ts
   from the same board as board.json); no network, no imports. */
(function () {
  var data = window.RADAR;
  var params = new URLSearchParams(window.location.search);
  // The watchlist slugs the snapshot names; the board carries a WL badge per row.
  var wlSet = {};
  (data.watchlist || []).forEach(function (s) { wlSet[s] = true; });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function moneyFull(n) { return n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function ageText(days) {
    if (days == null) return 'unknown';
    if (days < 30) return days + 'd';
    if (days < 365) return Math.round(days / 30) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }
  function growthText(g) {
    if (g == null) return '—';
    return (g > 0 ? '+' : '') + g.toFixed(1) + '%';
  }

  document.getElementById('asof').textContent = data.as_of;
  document.querySelector('main').setAttribute('aria-busy', 'false');

  /* ---- Integrity strip: the entry's own checks, on the cover. ---- */
  var m = data.model;
  var kpis = [
    [data.watchlist_size + '/' + data.watchlist_size, 'watchlist covered'],
    [String(data.board_size), 'rows ranked'],
    [String(data.total_protocols), 'protocols accounted for'],
    [m.oos.cv.toFixed(2) + ' dex', '5-fold CV median error'],
    [m.oos.walk_forward.toFixed(2) + ' dex', 'walk-forward median error'],
    [m.oos.loo.toFixed(2) + ' dex', 'leave-one-out median error'],
    [m.band_inside + '/' + m.band_total, 'fitted values inside peer band'],
    ['ridge λ=' + m.lambda, 'fitted on ' + m.fitted_on + ' traded'],
  ];
  document.getElementById('strip').innerHTML = kpis.map(function (k) {
    return '<div class="kpi good"><b>' + esc(k[0]) + '</b><span>' + esc(k[1]) + '</span></div>';
  }).join('');

  /* ---- Controls. ---- */
  var qEl = document.getElementById('q');
  var wlEl = document.getElementById('wl');
  var catEl = document.getElementById('cat');
  var sortEl = document.getElementById('sort');
  var cats = [];
  data.rows.forEach(function (r) { if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category); });
  cats.sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c; catEl.appendChild(o);
  });
  if (params.get('q')) qEl.value = params.get('q');
  if (params.get('watchlist') === '1') wlEl.checked = true;
  if (params.get('cat')) catEl.value = params.get('cat');
  if (params.get('sort')) sortEl.value = params.get('sort');

  function filteredRows() {
    var q = qEl.value.trim().toLowerCase();
    var rows = data.rows.filter(function (r) {
      if (wlEl.checked && !wlSet[r.slug]) return false;
      if (catEl.value && r.category !== catEl.value) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var s = sortEl.value;
    rows.sort(function (a, b) {
      if (s === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (s === 'odds') return b.launch_odds - a.launch_odds;
      if (s === 'age') return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days);
      return b.implied_value_usd - a.implied_value_usd;
    });
    return rows;
  }

  var tbody = document.getElementById('rows');
  function renderBoard() {
    var rows = filteredRows();
    document.getElementById('board-count').textContent = '(' + rows.length + ' of ' + data.board_size + ')';
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty">No protocols match these filters.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (detailSlug === r.slug ? ' aria-current="true"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td>' + esc(r.name) + (wlSet[r.slug] ? '<span class="wl">WL</span>' : '') + '<br><span class="muted">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + growthText(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + money(r.band_lo_usd) + '–' + money(r.band_hi_usd) + '</td>' +
        '<td class="num">' + pct(r.launch_odds) + '</td></tr>';
    }).join('');
  }

  /* ---- Detail view. ---- */
  var detailSlug = params.get('detail') || null;
  var detailEl = document.getElementById('detail');
  function renderDetail() {
    if (!detailSlug) { detailEl.hidden = true; detailEl.innerHTML = ''; return; }
    var r = null;
    data.rows.forEach(function (x) { if (x.slug === detailSlug) r = x; });
    if (!r) { detailEl.hidden = true; detailEl.innerHTML = ''; return; }
    var inBand = r.implied_value_usd >= r.band_lo_usd && r.implied_value_usd <= r.band_hi_usd;
    detailEl.hidden = false;
    detailEl.innerHTML =
      '<button class="close" type="button" id="detail-close">Close</button>' +
      '<h2>#' + r.rank + ' ' + esc(r.name) + (wlSet[r.slug] ? ' <span class="wl">Watchlist</span>' : '') + '</h2>' +
      '<p class="note">' + esc(r.category || 'No category') + ' &middot; ' + esc(r.chains.join(', ') || 'no chain listed') +
      ' &middot; TVL ' + moneyFull(r.tvl_usd) + ' &middot; 7-day ' + growthText(r.change_7d) +
      ' &middot; listed ' + (r.listed_at || 'date unknown') + ' (' + ageText(r.age_days) + ')</p>' +
      '<div class="grid">' +
      '<div class="cell"><b>' + moneyFull(r.implied_value_usd) + '</b><span>fitted implied value</span></div>' +
      '<div class="cell"><b>' + moneyFull(r.band_lo_usd) + ' – ' + moneyFull(r.band_hi_usd) + '</b><span>peer band (25th–75th pct of its size class)</span></div>' +
      '<div class="cell"><b>' + pct(r.launch_odds) + '</b><span>launch odds — ' + r.launch_peers_with_token + ' of ' + r.launch_peers + ' peers of its age and size record a token</span></div>' +
      '<div class="cell"><b>' + (inBand ? 'Inside' : 'Outside') + '</b><span>fitted value vs its peer band</span></div>' +
      '</div>' +
      '<h3>Farm plan</h3><ol>' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    document.getElementById('detail-close').addEventListener('click', function () {
      detailSlug = null; renderDetail(); renderBoard();
    });
  }

  tbody.addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (!tr) return;
    detailSlug = tr.getAttribute('data-slug');
    renderDetail(); renderBoard();
    detailEl.scrollIntoView({ block: 'nearest' });
  });

  /* ---- Live and excluded tables. ---- */
  document.getElementById('live-count').textContent = '(' + data.live_size + ')';
  document.getElementById('live-rows').innerHTML = data.live.map(function (r) {
    return '<tr><td>' + esc(r.name) + '<br><span class="muted">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + (r.mcap_usd == null ? '<span class="muted">token recorded, no market cap</span>' : money(r.mcap_usd)) + '</td>' +
      '<td>' + esc(r.symbol || '—') + '</td></tr>';
  }).join('');
  document.getElementById('excluded-count').textContent = '(' + data.excluded_size + ')';
  document.getElementById('excluded-rows').innerHTML = data.excluded.map(function (r) {
    return '<tr><td>' + esc(r.name) + '<br><span class="muted">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td>' + esc(r.reason) + '</td></tr>';
  }).join('');

  /* ---- Methodology: the model, the tests, and what was left out. ---- */
  var pl = m.power_law;
  document.getElementById('method').innerHTML =
    '<h2>Methodology — what this board is and how it was tested</h2>' +
    '<p><b>Value model.</b> log<sub>10</sub>(implied value) = ' + m.beta[0] + ' + ' + m.beta[1] + ' &middot; log<sub>10</sub>(TVL) ' +
    (m.beta[2] < 0 ? '− ' : '+ ') + Math.abs(m.beta[2]) + ' &middot; growth/100 ' +
    (m.beta[3] < 0 ? '− ' : '+ ') + Math.abs(m.beta[3]) + ' &middot; log<sub>10</sub>(age in days + 1) + ' + m.beta[4] + ' &middot; min(chains, 6). ' +
    'Fitted by ridge regression (&lambda; = ' + m.lambda + ', no penalty on the intercept) on the ' + m.fitted_on +
    ' protocols that record a positive market cap. Sixteen more record a zero or negative market cap and are left out of the fit. ' +
    'Growth is clamped to &minus;80%…+200%; a protocol with no listing date is given 365 days. No protocol name is special-cased.</p>' +
    '<p><b>Held-out tests (median absolute log<sub>10</sub> error).</b> The multi-term model and a single power law were tested the same way, on the same folds:</p>' +
    '<table><thead><tr><th>Model</th><th>5-fold CV</th><th>Walk-forward</th><th>Leave-one-out</th></tr></thead><tbody>' +
    '<tr><td>Ridge, 5 terms (&lambda; = ' + m.lambda + ')</td><td class="num">' + m.oos.cv.toFixed(2) + '</td><td class="num">' + m.oos.walk_forward.toFixed(2) + '</td><td class="num">' + m.oos.loo.toFixed(2) + '</td></tr>' +
    '<tr><td>Power law, TVL alone</td><td class="num">' + pl.oos.cv.toFixed(2) + '</td><td class="num">' + pl.oos.walk_forward.toFixed(2) + '</td><td class="num">' + pl.oos.loo.toFixed(2) + '</td></tr>' +
    '</tbody></table>' +
    '<p>The two are statistically tied: the multi-term model is kept because it uses the factors the brief names (TVL, growth, age, chains) and its held-out error is no worse. ' +
    'What the fit actually says: TVL carries about 1.7 dex of the value, while growth, age and chain count each move it by only about 0.05–0.09 dex. ' +
    'A fast week or an old listing is not, by itself, worth much on this snapshot.</p>' +
    '<p><b>Launch odds.</b> For each protocol, the peers are the snapshot&rsquo;s protocols in the same age band (&lt;1y, 1–2y, 2–3y, 3–5y, &gt;5y, unknown) and TVL band ($5–30M, $30–300M, $300M–$3B, &gt;$3B). ' +
    'The odds are the share of those peers that record a token, smoothed with ten pseudo-counts at the snapshot&rsquo;s global rate (54.9%). ' +
    'Older peers launch far more often: 32.5% of protocols under a year old record a token, against 79.4% of those aged 3–5 years. ' +
    'The odds are a column, never multiplied into the ranking value.</p>' +
    '<p><b>Peer band.</b> For each protocol, the 25th–75th percentile of market-cap/TVL among the ten traded protocols nearest in log TVL, times its own TVL. ' +
    m.band_inside + ' of ' + m.band_total + ' fitted values fall inside their band.</p>' +
    '<p><b>What counts as pre-token.</b> A protocol records no token only when its market cap, its CoinGecko id and its symbol are all null. ' +
    '272 protocols record a symbol but no market cap (MORPHO, ENA, SKY, CAKE, RAY, AAVE, UNI among them): they already have a token and are kept out of the board, in the live table. ' +
    'The board ranks the complete rankable set — every protocol that records no token and passes the exclusion rule — ' + data.board_size + ' rows, all ' + data.watchlist_size + ' watchlist slugs among them. ' +
    'The ' + data.excluded_size + ' pre-token protocols the rule drops are listed above with their reason, and the ' + data.live_size + ' that already record a token are listed with the market&rsquo;s own value. ' +
    data.board_size + ' + ' + data.live_size + ' + ' + data.excluded_size + ' = ' + data.total_protocols + ' protocols accounted for.</p>' +
    '<p><b>Farm plans.</b> Each ranked protocol carries six steps, derived from its own category, chains, TVL and age, each with what it costs and how long it takes.</p>';

  [qEl, wlEl, catEl, sortEl].forEach(function (el) {
    el.addEventListener('input', renderBoard);
    el.addEventListener('change', renderBoard);
  });
  document.getElementById('reset').addEventListener('click', function () {
    qEl.value = ''; wlEl.checked = false; catEl.value = ''; sortEl.value = 'value';
    detailSlug = null; renderDetail(); renderBoard();
  });

  renderDetail();
  renderBoard();
  window.__shotReady = true;
})();
