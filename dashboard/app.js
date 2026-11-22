/* Farm Ledger — board rendering. Reads window.RADAR (written by main.ts
   from the same board as board.json); no network, no imports. */
(function () {
  var data = window.RADAR;
  var meta = document.getElementById('meta-line');
  if (!data || !Array.isArray(data.rows)) {
    meta.textContent = 'No board data found next to this page (data.js).';
    return;
  }
  var rows = data.rows;
  var params = new URLSearchParams(window.location.search);

  var money = function (n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  var usd0 = function (n) { return '$' + Math.round(n).toLocaleString('en-US'); };
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };

  meta.textContent = rows.length + ' pre-token protocols ranked · snapshot ' + data.as_of +
    ' · ' + rows.filter(function (r) { return r.on_watchlist; }).length + ' on the house watchlist · implied value = P(launch) × FDV';

  var catSel = document.getElementById('cat');
  var cats = [];
  rows.forEach(function (r) {
    var c = r.category || 'Uncategorized';
    if (cats.indexOf(c) < 0) cats.push(c);
  });
  cats.sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c; catSel.appendChild(o);
  });

  var state = {
    sort: params.get('sort') || 'rank',
    desc: (params.get('sort') || 'rank') !== 'rank' && (params.get('sort') || 'rank') !== 'name',
    q: '',
    watch: params.get('watchlist') === '1',
    cat: '',
  };
  if (state.watch) document.getElementById('watch-only').checked = true;

  var tbody = document.getElementById('rows');
  var countEl = document.getElementById('count');
  var detailEl = document.getElementById('detail');

  function visible() {
    var q = state.q.toLowerCase();
    return rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.cat && (r.category || 'Uncategorized') !== state.cat) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0 &&
        r.chains.join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function render() {
    var list = visible().slice();
    var key = state.sort;
    list.sort(function (a, b) {
      var av = a[key], bv = b[key];
      var cmp = typeof av === 'string' ? (av < bv ? -1 : av > bv ? 1 : 0) : av - bv;
      if (cmp === 0) cmp = a.rank - b.rank;
      return state.desc ? -cmp : cmp;
    });
    var html = '';
    list.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '"' + (r.on_watchlist ? ' class="watch"' : '') + '>' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong>' + (r.on_watchlist ? '<span class="badge">watchlist</span>' : '') +
        '<br><span style="color:#57534a;font-size:12px">' + esc(r.category || 'Uncategorized') + ' · ' + esc(r.chains.join(', ')) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + money(r.fdv_usd) + '</td>' +
        '<td class="num">' + r.p_launch.toFixed(2) + '</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong></td>' +
        '<td class="num">' + money(r.band_lo_usd) + '–' + money(r.band_hi_usd) + '</td>' +
        '<td class="num">$' + r.efp100_usd.toFixed(2) + '</td></tr>';
    });
    tbody.innerHTML = html || '<tr><td colspan="8">No protocols match this filter.</td></tr>';
    countEl.textContent = list.length + ' of ' + rows.length + ' shown';
    document.querySelectorAll('#board thead th').forEach(function (th) {
      th.classList.toggle('sorted', th.getAttribute('data-sort') === key);
      th.classList.toggle('desc', th.getAttribute('data-sort') === key && state.desc);
    });
  }

  function showDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) { detailEl.hidden = true; detailEl.innerHTML = ''; return; }
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    detailEl.innerHTML =
      '<button class="close" id="detail-close">Close</button>' +
      '<h2>' + esc(r.name) + ' <span style="color:#57534a;font-size:15px">rank #' + r.rank +
      (r.on_watchlist ? ' · watchlist' : '') + '</span></h2>' +
      '<p class="sub">' + esc(r.category || 'Uncategorized') + ' · ' + esc(r.chains.join(', ')) + '</p>' +
      '<dl>' +
      '<div><dt>TVL</dt><dd>' + usd0(r.tvl_usd) + '</dd></div>' +
      '<div><dt>7-day growth</dt><dd>' + r.growth_pct.toFixed(1) + '%</dd></div>' +
      '<div><dt>Age</dt><dd>' + r.age_days + ' days</dd></div>' +
      '<div><dt>Fitted FDV</dt><dd>' + usd0(r.fdv_usd) + '</dd></div>' +
      '<div><dt>P(launch)</dt><dd>' + r.p_launch.toFixed(3) + '</dd></div>' +
      '<div><dt>Sensitivity band</dt><dd>' + usd0(r.band_lo_usd) + ' – ' + usd0(r.band_hi_usd) + '</dd></div>' +
      '<div><dt>Implied value</dt><dd>' + usd0(r.implied_value_usd) + '</dd></div>' +
      '<div><dt>EFP / $100 farmed</dt><dd>$' + r.efp100_usd.toFixed(2) + '</dd></div>' +
      '</dl>' +
      '<p class="formula">Implied value = P(launch) &times; FDV = ' + r.p_launch.toFixed(3) + ' &times; ' + usd0(r.fdv_usd) +
      ' = ' + usd0(r.implied_value_usd) + '. The band is P &times; the 10 nearest traded peers’ market-cap/TVL quartiles &times; TVL; the FDV is clamped into that band first.</p>' +
      '<h3>How to farm it</h3><ol>' + steps + '</ol>';
    detailEl.hidden = false;
    document.getElementById('detail-close').addEventListener('click', function () {
      detailEl.hidden = true; detailEl.innerHTML = '';
    });
  }

  tbody.addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (!tr) return;
    showDetail(tr.getAttribute('data-slug'));
    detailEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.querySelectorAll('#board thead th').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) { state.desc = !state.desc; }
      else { state.sort = key; state.desc = key !== 'rank' && key !== 'name'; }
      render();
    });
  });

  document.getElementById('q').addEventListener('input', function (ev) { state.q = ev.target.value; render(); });
  document.getElementById('watch-only').addEventListener('change', function (ev) { state.watch = ev.target.checked; render(); });
  catSel.addEventListener('change', function (ev) { state.cat = ev.target.value; render(); });

  var liveHtml = '';
  (data.live || []).forEach(function (r) {
    liveHtml += '<tr><td><strong>' + esc(r.name) + '</strong></td><td>' + esc(r.symbol || '—') +
      '</td><td class="num">' + usd0(r.mcap_usd) + '</td></tr>';
  });
  document.getElementById('live-rows').innerHTML = liveHtml;

  render();
  if (params.get('detail')) {
    showDetail(params.get('detail'));
    setTimeout(function () { detailEl.scrollIntoView({ block: 'start' }); }, 50);
  }
})();
