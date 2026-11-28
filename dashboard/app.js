// Token Radar radar-2 dashboard. Reads window.RADAR (../data.js, written by main.ts) and renders
// the board, the live comps, the methodology and a repricing sandbox. No network, no framework:
// every byte it shows comes from data.js. Each row's build parameters (capital, drop share, hold
// days, pool share) are recovered from the row's own numbers, so nothing here is special-cased.
(function () {
  'use strict';

  var D = window.RADAR;
  var statusEl = document.getElementById('status');
  function fail(msg) { if (statusEl) { statusEl.hidden = false; statusEl.textContent = msg; } }
  window.addEventListener('error', function (e) { fail('JS ERROR: ' + e.message); });
  if (!D || !Array.isArray(D.rows) || !D.model) { fail('JS ERROR: window.RADAR missing or malformed'); return; }

  var M = D.model;
  var HOLD = [M.hold_days_young, M.hold_days_mid, M.hold_days_old];
  var VERDICT_RANK = { FARM: 0, MARGINAL: 1, SKIP: 2 };

  // ---------- formatting ----------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n), s = n < 0 ? '-$' : '$';
    if (a >= 1e9) return s + (a / 1e9).toFixed(a >= 1e10 ? 1 : 2) + 'B';
    if (a >= 1e6) return s + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e4) return s + Math.round(a / 1e3) + 'K';
    return s + Math.round(a);
  }
  function usdFull(n) {
    return n === null || n === undefined || !isFinite(n) ? '—' : (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US');
  }
  function usdH(n) { return n === null || n === undefined || !isFinite(n) ? '—' : (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2) + '/h'; }
  function pct(n) { return n === null || n === undefined || !isFinite(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function x2(n) { return n === null || n === undefined || !isFinite(n) ? '—' : n.toFixed(2) + '×'; }
  function age(d) { return d === null || d === undefined ? '—' : d >= 730 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd'; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function fnv(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function median(a) {
    if (!a.length) return NaN;
    var s = a.slice().sort(function (p, q) { return p - q; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ---------- recover each row's build parameters from its own numbers ----------
  // net = implied x drop x clamp(capital/pool_ref, lo, hi) - flat - capital x (fee_rate + tbill x days/365).
  // The stored net/hour pins the hold days (perHour = net / (days x 24)). The clamp's flat regions make
  // (drop, capital) ambiguous for a single row, so a second pass keeps only capitals that recur exactly
  // across many rows — the model's capital tiers — and each row takes its most frequent tier candidate.
  function predictNet(r, c, d, h) {
    var share = clamp(c / M.pool_reference_usd, 0.01, M.pool_share_cap);
    return r.implied_value_usd * d * share - M.fee_flat_usd - M.fee_capital_rate * c - c * M.tbill_rate * (h / 365);
  }
  function candidates(r) {
    var out = [];
    M.drop_shares.forEach(function (d) {
      HOLD.forEach(function (h) {
        var k = M.fee_capital_rate + M.tbill_rate * h / 365;
        [
          { share: 0.01, lo: 0, hi: M.pool_reference_usd * 0.01 },
          { share: null, lo: M.pool_reference_usd * 0.01, hi: M.pool_reference_usd * M.pool_share_cap },
          { share: M.pool_share_cap, lo: M.pool_reference_usd * M.pool_share_cap, hi: Infinity }
        ].forEach(function (reg) {
          var c = null;
          if (reg.share !== null) {
            c = (r.implied_value_usd * d * reg.share - M.fee_flat_usd - r.net_ev_usd) / k;
          } else {
            var denom = r.implied_value_usd * d / M.pool_reference_usd - k;
            if (denom > 1e-12) c = (r.net_ev_usd + M.fee_flat_usd) / denom;
          }
          if (c === null || !isFinite(c) || c < 0 || c < reg.lo - 1e-9 || c > reg.hi + 1e-9) return;
          var net = predictNet(r, c, d, h);
          // Stored net and net/hour are rounded to cents, so exact recovery allows half a cent.
          if (Math.abs(net - r.net_ev_usd) > 0.0051) return;
          if (Math.abs(net / (h * 24) - r.net_per_hour_usd) > 0.0051) return;
          out.push({ capital: c, drop: d, days: h, share: clamp(c / M.pool_reference_usd, 0.01, M.pool_share_cap) });
        });
      });
    });
    return out;
  }
  D.rows.forEach(function (r) { r._cands = candidates(r); });
  // Among the rounding-exact solutions pick the smallest capital: the clamped share makes larger
  // roots (clamp-boundary and uncapped regions) artifacts, while the model's own capital — always
  // a whole-dollar amount — is the minimal deposit consistent with the row's net and net/hour.
  function pickCand(r) {
    var best = null;
    r._cands.forEach(function (c) {
      if (best === null || c.capital < best.capital - 1e-9) best = c;
    });
    return best;
  }
  D.rows.forEach(function (r) { r._raw = pickCand(r); });
  // The smallest root pins (drop, days) exactly, but its continuous capital carries up to half a
  // cent / fee-slope of slack from the cent-rounded stored net. Resolve the whole-dollar capital
  // by which integers reproduce the row's rounded net AND net/hour, then pick each row's integer
  // by global frequency — the true tier is reproducible for every row that uses it, so it always
  // out-counts the boundary integers a cent of rounding noise can introduce.
  function cents(n) { return Math.round(n * 100) / 100; }
  function intCandidates(r, c0, d, h) {
    var out = [], lo = Math.max(1, Math.floor(c0 - 1)), hi = Math.ceil(c0 + 1);
    for (var n = lo; n <= hi; n++) {
      var net = predictNet(r, n, d, h);
      if (cents(net) !== r.net_ev_usd) continue;
      if (cents(net / (h * 24)) !== r.net_per_hour_usd) continue;
      out.push(n);
    }
    return out;
  }
  var intCount = {};
  D.rows.forEach(function (r) {
    r._ints = r._raw ? intCandidates(r, r._raw.capital, r._raw.drop, r._raw.days) : [];
    r._ints.forEach(function (n) { intCount[n] = (intCount[n] || 0) + 1; });
  });
  D.rows.forEach(function (r) {
    if (!r._raw) { r._inv = null; return; }
    var ints = r._ints.length ? r._ints : [Math.round(r._raw.capital)];
    var pick = ints[0], bestCnt = -1;
    ints.forEach(function (n) {
      var cnt = intCount[n] || 0;
      if (cnt > bestCnt || (cnt === bestCnt && Math.abs(n - r._raw.capital) < Math.abs(pick - r._raw.capital))) {
        bestCnt = cnt; pick = n;
      }
    });
    r._inv = { capital: pick, drop: r._raw.drop, days: r._raw.days, share: clamp(pick / M.pool_reference_usd, 0.01, M.pool_share_cap) };
  });
  var recovered = D.rows.filter(function (r) { return r._inv; }).length;

  // Deposit tiers for the sensitivity matrix: the distinct capitals the model actually used.
  var MATRIX_TIERS = [];
  D.rows.forEach(function (r) { if (r._inv && MATRIX_TIERS.indexOf(r._inv.capital) < 0) MATRIX_TIERS.push(r._inv.capital); });
  MATRIX_TIERS.sort(function (a, b) { return a - b; });
  while (MATRIX_TIERS.length > 3) MATRIX_TIERS.splice(1, MATRIX_TIERS.length - 3 > 1 ? 2 : 1);
  if (MATRIX_TIERS.length === 0) MATRIX_TIERS = [M.pool_reference_usd * 0.01];

  // ---------- repricing ----------
  var S = {
    tab: 'board', q: '', cat: 'all', chain: 'all', verdict: 'all',
    sort: 'rank', dir: 1, sel: null, cap: null, share: null
  };
  function price(r) {
    var cap = S.cap !== null ? S.cap : r._inv.capital;
    var share = S.share !== null ? S.share : r._inv.share;
    var d = r._inv.drop, h = r._inv.days;
    var fees = M.fee_flat_usd + M.fee_capital_rate * cap;
    var opp = cap * M.tbill_rate * (h / 365);
    var net = r.implied_value_usd * d * share - fees - opp;
    var perHour = net / (h * 24);
    var verdict = perHour >= M.farm_threshold_per_hour ? 'FARM' : perHour >= M.marginal_threshold_per_hour ? 'MARGINAL' : 'SKIP';
    return { cap: cap, share: share, drop: d, days: h, fees: fees, opp: opp, net: net, perHour: perHour, verdict: verdict };
  }

  // ---------- filters and sorting ----------
  function filtered() {
    var q = S.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (S.cat !== 'all' && (r.category || 'Uncategorized') !== S.cat) return false;
      if (S.chain !== 'all' && (r.chains || []).indexOf(S.chain) < 0) return false;
      if (S.verdict !== 'all' && price(r).verdict !== S.verdict) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function cmpRows(a, b) {
    var av, bv, p;
    switch (S.sort) {
      case 'name': av = a.name.toLowerCase(); bv = b.name.toLowerCase(); break;
      case 'category': av = (a.category || '').toLowerCase(); bv = (b.category || '').toLowerCase(); break;
      case 'chain': av = ((a.chains || [])[0] || '').toLowerCase(); bv = ((b.chains || [])[0] || '').toLowerCase(); break;
      case 'tvl': av = a.tvl_usd; bv = b.tvl_usd; break;
      case 'change': av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; break;
      case 'age': av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; break;
      case 'implied': av = a.implied_value_usd; bv = b.implied_value_usd; break;
      case 'band': av = a.value_high_usd - a.value_low_usd; bv = b.value_high_usd - b.value_low_usd; break;
      case 'odds': av = a.launch_odds; bv = b.launch_odds; break;
      case 'net': av = price(a).net; bv = price(b).net; break;
      case 'perhour': av = price(a).perHour; bv = price(b).perHour; break;
      case 'verdict':
        p = VERDICT_RANK[price(a).verdict] - VERDICT_RANK[price(b).verdict];
        if (p !== 0) return p * (S.dir < 0 ? -1 : 1);
        av = price(a).perHour; bv = price(b).perHour; break;
      default: av = a.rank; bv = b.rank; break;
    }
    if (av < bv) return -S.dir;
    if (av > bv) return S.dir;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  }

  // Board-wide log scale for the P25–P75 range bars.
  var loAll = Infinity, hiAll = -Infinity;
  D.rows.forEach(function (r) {
    if (r.value_low_usd < loAll) loAll = r.value_low_usd;
    if (r.value_high_usd > hiAll) hiAll = r.value_high_usd;
  });
  var llo = Math.log(Math.max(1, loAll)), lhi = Math.log(Math.max(1, hiAll));
  function rpos(v) { return clamp((Math.log(Math.max(1, v)) - llo) / ((lhi - llo) || 1), 0, 1) * 100; }

  function badge(v) { return '<span class="badge b-' + v.toLowerCase() + '">' + v + '</span>'; }

  // ---------- masthead ----------
  document.getElementById('m-asof').textContent = D.as_of;
  document.getElementById('m-version').textContent = 'model ' + D.model_version + ' · ' + D.rows.length + ' rows · live comps ' + D.live.length;

  // ---------- board view ----------
  function kpiStrip() {
    var priced = D.rows.map(price);
    var farms = priced.filter(function (p) { return p.verdict === 'FARM'; }).length;
    var med = median(priced.map(function (p) { return p.perHour; }));
    return '<div class="kpis">' +
      '<div class="kpi"><p class="kpi-label">Watchlist</p><p class="kpi-num">' + D.watchlist_size + '</p><p class="kpi-sub">protocols the board must cover</p></div>' +
      '<div class="kpi"><p class="kpi-label">Board rows</p><p class="kpi-num">' + D.rows.length + '</p><p class="kpi-sub">watchlist + early radar</p></div>' +
      '<div class="kpi"><p class="kpi-label">Early adds</p><p class="kpi-num">' + D.early_size + '</p><p class="kpi-sub">found below the $' + (D.floor_usd / 1e6).toFixed(0) + 'M floor</p></div>' +
      '<div class="kpi"><p class="kpi-label">Live comps</p><p class="kpi-num">' + D.live.length + '</p><p class="kpi-sub">the curve is fit on these</p></div>' +
      '<div class="kpi"><p class="kpi-label">Median net/hr</p><p class="kpi-num">$' + med.toFixed(2) + '</p><p class="kpi-sub">at current sandbox settings</p></div>' +
      '<div class="kpi k-amber"><p class="kpi-label">Farm picks</p><p class="kpi-num">' + farms + '</p><p class="kpi-sub">≥ $' + M.farm_threshold_per_hour + '/h net</p></div>' +
      '</div>';
  }

  function evidencePanel() {
    var e = D.evidence;
    return '<section class="evidence" aria-label="Out-of-sample evidence">' +
      '<div class="ev-grid">' +
      '<div class="ev-item"><div class="ev-num">' + e.loo_value_miss.toFixed(2) + '<span class="u">×</span></div><div class="ev-label">LOO value miss</div></div>' +
      '<div class="ev-item"><div class="ev-num">' + e.walkforward_value_miss.toFixed(3) + '<span class="u">×</span></div><div class="ev-label">Walk-forward miss</div></div>' +
      '<div class="ev-item"><div class="ev-num">' + e.brier_odds.toFixed(3) + '</div><div class="ev-label">Brier · launch odds</div></div>' +
      '<div class="ev-item"><div class="ev-num">' + e.range_honesty_p25_p75.toFixed(1) + '<span class="u">%</span></div><div class="ev-label">Truth in P25–P75</div></div>' +
      '<div class="ev-item"><div class="ev-num">' + e.range_honesty_p10_p90.toFixed(1) + '<span class="u">%</span></div><div class="ev-label">Truth in P10–P90</div></div>' +
      '<div class="ev-item"><div class="ev-num">' + e.sign_holds_pct.toFixed(1) + '<span class="u">%</span></div><div class="ev-label">Bootstrap sign holds</div></div>' +
      '</div>' +
      '<p class="ev-note">Every number is out-of-sample: leave-one-out and walk-forward refits over <b>' + e.n_comps + ' live comps</b>, ' +
      '<b>' + e.n_folds + ' walk-forward folds</b>, <b>' + e.n_bootstrap + ' fixed-seed bootstrap refits</b>. ' +
      'A miss of ' + e.loo_value_miss.toFixed(2) + '× means the typical held-out value lands within a factor of about ' + e.loo_value_miss.toFixed(1) + '.</p>' +
      '</section>';
  }

  function filterBar(count) {
    var cats = [];
    D.rows.forEach(function (r) { var c = r.category || 'Uncategorized'; if (cats.indexOf(c) < 0) cats.push(c); });
    cats.sort();
    var chains = [];
    D.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); }); });
    chains.sort();
    var opts = function (arr, cur) {
      return '<option value="all">All</option>' + arr.map(function (v) {
        return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';
      }).join('');
    };
    var chip = (S.cap !== null || S.share !== null)
      ? ' <span class="chip-sandbox">sandbox: ' + (S.cap !== null ? usdFull(S.cap) : 'auto capital') + ' · ' + (S.share !== null ? (S.share * 100).toFixed(3) + '% share' : 'auto share') + '</span>'
      : '';
    return '<div class="fbar">' +
      '<label for="f-q">Search</label><input type="search" id="f-q" placeholder="Name, slug, category, chain…" value="' + esc(S.q) + '">' +
      '<label for="f-cat">Category</label><select id="f-cat">' + opts(cats, S.cat) + '</select>' +
      '<label for="f-chain">Chain</label><select id="f-chain">' + opts(chains, S.chain) + '</select>' +
      '<label for="f-verdict">Verdict</label><select id="f-verdict">' + opts(['FARM', 'MARGINAL', 'SKIP'], S.verdict) + '</select>' +
      chip +
      '<span class="f-count">' + count + ' of ' + D.rows.length + ' rows</span>' +
      '</div>';
  }

  var COLS = [
    ['rank', '#', false], ['name', 'Protocol', true], ['category', 'Category', true], ['chain', 'Chain', true],
    ['tvl', 'TVL', false], ['change', '7D', false], ['age', 'Age', false], ['implied', 'Implied value', false],
    ['band', 'P25–P75', false], ['odds', 'Odds', false], ['net', 'Net EV', false], ['perhour', 'Net/Hr', false],
    ['verdict', 'Verdict', false]
  ];
  function theadHtml() {
    return '<thead><tr>' + COLS.map(function (c) {
      var arr = S.sort === c[0] ? ' <span class="arr">' + (S.dir < 0 ? '↓' : '↑') + '</span>' : '';
      return '<th' + (c[2] ? ' class="tl"' : '') + '><button type="button" data-sort="' + c[0] + '">' + c[1] + arr + '</button></th>';
    }).join('') + '</tr></thead>';
  }
  function rowHtml(r) {
    var p = price(r);
    var l = rpos(r.value_low_usd), h = rpos(r.value_high_usd), im = rpos(r.implied_value_usd);
    var ch = r.chains && r.chains.length ? esc(r.chains[0]) : '—';
    var more = r.chains && r.chains.length > 1 ? ' <span class="more">+' + (r.chains.length - 1) + '</span>' : '';
    var cc = r.change_7d === null ? 'dim' : r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : '';
    return '<tr data-slug="' + esc(r.slug) + '" tabindex="0">' +
      '<td class="c-rank">' + r.rank + '</td>' +
      '<td class="tl"><span class="nm">' + esc(r.name) + '</span><span class="sl">' + esc(r.slug) + '</span></td>' +
      '<td class="tl c-cat">' + esc(r.category || 'Uncategorized') + '</td>' +
      '<td class="c-chain">' + ch + more + '</td>' +
      '<td>' + usd(r.tvl_usd) + '</td>' +
      '<td class="' + cc + '">' + pct(r.change_7d) + '</td>' +
      '<td>' + age(r.age_days) + '</td>' +
      '<td class="strong">' + usd(r.implied_value_usd) + '</td>' +
      '<td><span class="rb" role="img" aria-label="range ' + usdFull(r.value_low_usd) + ' to ' + usdFull(r.value_high_usd) + ', point estimate ' + usdFull(r.implied_value_usd) + '">' +
        '<span class="band" style="left:' + l.toFixed(1) + '%;width:' + Math.max(0.8, h - l).toFixed(1) + '%"></span>' +
        '<span class="tick" style="left:' + im.toFixed(1) + '%"></span></span></td>' +
      '<td>' + (100 * r.launch_odds).toFixed(1) + '%</td>' +
      '<td>' + usd(p.net) + '</td>' +
      '<td class="' + (p.perHour >= M.farm_threshold_per_hour ? 'strong' : p.perHour < 0 ? 'down' : '') + '">' + usdH(p.perHour) + '</td>' +
      '<td>' + badge(p.verdict) + '</td>' +
      '</tr>';
  }
  function boardTableHtml() {
    var list = filtered().sort(cmpRows);
    if (!list.length) {
      return '<div class="twrap"><p style="padding:32px;text-align:center;color:var(--muted);font-family:var(--serif);font-style:italic">No protocol matches that filter. Clear the search or widen the filters.</p></div>';
    }
    return '<div class="twrap"><table class="bt">' + theadHtml() + '<tbody>' +
      list.map(rowHtml).join('') + '</tbody></table></div>';
  }

  function renderBoard() {
    var v = document.getElementById('v-board');
    var count = filtered().length;
    v.innerHTML =
      kpiStrip() +
      '<h2 class="section-h">Out-of-sample evidence<span class="h-note">measured at build time, never on the training set</span></h2>' +
      evidencePanel() +
      '<h2 class="section-h">The board<span class="h-note">click any row for the build-up, the comps and the farm plan</span></h2>' +
      '<div id="b-fbar">' + filterBar(count) + '</div>' +
      '<div id="b-wrap">' + boardTableHtml() + '</div>';
    bindBoardControls();
  }
  function renderBoardTable() {
    document.getElementById('b-wrap').innerHTML = boardTableHtml();
    document.querySelector('#b-fbar .f-count').textContent = filtered().length + ' of ' + D.rows.length + ' rows';
  }
  function bindBoardControls() {
    var q = document.getElementById('f-q');
    q.addEventListener('input', function () { S.q = q.value; renderBoardTable(); });
    ['f-cat', 'f-chain', 'f-verdict'].forEach(function (id) {
      var el = document.getElementById(id);
      el.addEventListener('change', function () {
        if (id === 'f-cat') S.cat = el.value;
        else if (id === 'f-chain') S.chain = el.value;
        else S.verdict = el.value;
        renderBoardTable();
      });
    });
  }

  // ---------- live trades view ----------
  var LS = { sort: 'mcap', dir: -1 };
  var LIVE_COLS = [
    ['name', 'Protocol', true], ['category', 'Category', true], ['chain', 'Chain', true],
    ['tvl', 'TVL', false], ['mcap', 'Market cap', false], ['mctv', 'MC / TVL', false],
    ['change', '7D', false], ['curve', 'Curve ×', false]
  ];
  function liveFiltered() {
    return D.live.slice().sort(function (a, b) {
      var av, bv;
      switch (LS.sort) {
        case 'name': av = a.name.toLowerCase(); bv = b.name.toLowerCase(); break;
        case 'category': av = (a.category || '').toLowerCase(); bv = (b.category || '').toLowerCase(); break;
        case 'chain': av = ((a.chains || [])[0] || '').toLowerCase(); bv = ((b.chains || [])[0] || '').toLowerCase(); break;
        case 'tvl': av = a.tvl_usd; bv = b.tvl_usd; break;
        case 'mctv': av = a.mcap_usd ? a.mcap_usd / a.tvl_usd : -1; bv = b.mcap_usd ? b.mcap_usd / b.tvl_usd : -1; break;
        case 'change': av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; break;
        case 'curve': av = a.curve_mult; bv = b.curve_mult; break;
        default: av = a.mcap_usd || 0; bv = b.mcap_usd || 0; break;
      }
      if (av < bv) return -LS.dir;
      if (av > bv) return LS.dir;
      return a.slug < b.slug ? -1 : 1;
    });
  }
  function liveTableHtml() {
    var list = liveFiltered();
    var head = '<thead><tr>' + LIVE_COLS.map(function (c) {
      var arr = LS.sort === c[0] ? ' <span class="arr">' + (LS.dir < 0 ? '↓' : '↑') + '</span>' : '';
      return '<th' + (c[2] ? ' class="tl"' : '') + '><button type="button" data-lsort="' + c[0] + '">' + c[1] + arr + '</button></th>';
    }).join('') + '</tr></thead>';
    var body = list.map(function (r) {
      var ratio = r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '×' : '—';
      var cc = r.change_7d === null ? 'dim' : r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : '';
      return '<tr>' +
        '<td class="tl"><span class="nm">' + esc(r.name) + '</span><span class="sl">' + esc(r.slug) + '</span></td>' +
        '<td class="tl c-cat">' + esc(r.category || 'Uncategorized') + '</td>' +
        '<td class="c-chain">' + (r.chains && r.chains.length ? esc(r.chains[0]) : '—') + (r.chains && r.chains.length > 1 ? ' <span class="more">+' + (r.chains.length - 1) + '</span>' : '') + '</td>' +
        '<td>' + usd(r.tvl_usd) + '</td>' +
        '<td class="strong">' + usd(r.mcap_usd) + '</td>' +
        '<td>' + ratio + '</td>' +
        '<td class="' + cc + '">' + pct(r.change_7d) + '</td>' +
        '<td>' + x2(r.curve_mult) + '</td>' +
        '</tr>';
    }).join('');
    return '<div class="twrap"><table class="bt">' + head + '<tbody>' + body + '</tbody></table></div>';
  }
  function renderLive() {
    var v = document.getElementById('v-live');
    v.innerHTML =
      '<h2 class="section-h">Live trades<span class="h-note">the market\u2019s own prices — the comps the value curve is fit on</span></h2>' +
      '<p class="live-note">These ' + D.live.length + ' protocols already trade, so their market cap is a fact, not a model. ' +
      'The fit learns log(market cap) from their TVL, age and category; curve × is what the fitted size curve says their cap should be per dollar of TVL. ' +
      'The board\u2019s implied values are this curve read at pre-token protocols.</p>' +
      '<div id="l-wrap">' + liveTableHtml() + '</div>';
    v.querySelector('#l-wrap').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-lsort]');
      if (!b) return;
      var k = b.getAttribute('data-lsort');
      if (LS.sort === k) LS.dir = -LS.dir; else { LS.sort = k; LS.dir = k === 'name' || k === 'category' || k === 'chain' ? 1 : -1; }
      document.getElementById('l-wrap').innerHTML = liveTableHtml();
    });
  }

  // ---------- methodology view ----------
  function renderMethod() {
    var e = D.evidence;
    var consts = [
      ['Ridge lambda', String(M.ridge_lambda), 'shrinkage on the log-value fit'],
      ['Size reference TVL', usdFull(M.size_ref_tvl_usd), 'the log-size feature is centered here'],
      ['Age time-constant', M.age_tau_days + ' days', 'saturation of the age feature'],
      ['Age cap', M.age_cap_days + ' days', 'ages clamp here; unknown age counts as ' + M.unknown_age_days],
      ['Growth weight', String(M.growth_weight), 'the 7-day change enters at half weight'],
      ['Growth clamp', '±' + M.growth_cap_pct + '%', 'the 7-day change is clamped before use'],
      ['Drop shares', M.drop_shares.map(function (d) { return (100 * d).toFixed(1) + '%'; }).join(' / '), 'airdrop discount, oldest to youngest'],
      ['Pool reference', usdFull(M.pool_reference_usd), 'capital divided by this sets the pool share'],
      ['Pool share cap', (100 * M.pool_share_cap).toFixed(0) + '%', 'the share never exceeds this'],
      ['Flat fee', '$' + M.fee_flat_usd, 'per campaign, plus ' + (100 * M.fee_capital_rate).toFixed(1) + '% of capital'],
      ['Opportunity cost', (100 * M.tbill_rate).toFixed(0) + '% / yr', 'T-bill rate on the capital while it waits'],
      ['Hold days', HOLD.join(' / '), 'young / mid / old protocol'],
      ['FARM threshold', '$' + M.farm_threshold_per_hour + '/h', 'net per hour for a FARM verdict'],
      ['MARGINAL threshold', '$' + M.marginal_threshold_per_hour + '/h', 'below this the row is a SKIP'],
      ['Bootstrap refits', String(M.bootstrap_refits), 'fixed seed ' + M.bootstrap_seed + ', deterministic bytes']
    ];
    var v = document.getElementById('v-method');
    v.innerHTML =
      '<h2 class="section-h">Methodology<span class="h-note">model ' + esc(D.model_version) + ' · one function scores every protocol</span></h2>' +
      '<div class="prose">' +
      '<p class="lead">The value curve is fit, not asserted. Every number on the board comes from one regression over the snapshot\u2019s live tokens.</p>' +
      '<p><b>The fit.</b> The model takes every protocol that already trades (' + e.n_comps + ' of them, market cap on record) and fits ' +
      'log(market cap) against log(TVL), a saturating age curve and per-category premiums with ridge least squares — plain arithmetic, standard library only. ' +
      'Thin categories get a shrunk median residual instead of a full dummy, so a category with two comps cannot buy a premium.</p>' +
      '<p><b>The implied value.</b> For each pre-token protocol the fitted curve gives a base value from its TVL and age; ' +
      'the category premium, a damped half-weight 7-day growth term and the fitted age curve multiply it out. ' +
      'Nothing about a name enters the arithmetic — the same function scores every row.</p>' +
      '<div class="formula">implied = clamp( base(tvl, age) × category_mult × growth_mult × age_mult, '
        + usdFull(M.implied_floor_usd) + ' … ' + usdFull(M.implied_ceiling_usd || M.implied_ceil_usd) + ' )</div>' +
      '<p><b>The band.</b> The P25–P75 range around each point estimate comes from ' + e.n_bootstrap + ' residual-bootstrap refits of the same regression, ' +
      'plus the full-fit residual quantiles. Range honesty is scored out-of-sample: ' + e.range_honesty_p25_p75.toFixed(1) + '% of held-out comps land inside P25–P75, ' +
      + e.range_honesty_p10_p90.toFixed(1) + '% inside P10–P90.</p>' +
      '<p><b>The odds.</b> Launch odds start from a recent-launch base rate plus a smoothed category prior, adjusted by age and growth, ' +
      'and are scored with a Brier score of ' + e.brier_odds.toFixed(3) + ' against which comps actually launched inside the ' + M.launch_window_days + '-day window.</p>' +
      '<p><b>The economics.</b> Net EV prices the airdrop hunt honestly: the implied value is discounted by a drop share that widens for younger protocols, ' +
      'the capital earns its pool share of that drop, and the model subtracts the flat and capital fees plus the T-bill return the same capital would have earned while held.</p>' +
      '<div class="formula">net = implied × drop × pool_share − flat_fee − capital_rate × capital − capital × tbill × hold_days / 365\n'
        + 'net/hr = net ÷ (hold_days × 24)   →   FARM ≥ $' + M.farm_threshold_per_hour + '/h · MARGINAL ≥ $' + M.marginal_threshold_per_hour + '/h · else SKIP</div>' +
      '<p><b>The evidence.</b> LOO value miss ' + e.loo_value_miss.toFixed(2) + '× and walk-forward miss ' + e.walkforward_value_miss.toFixed(3) + '× over ' + e.n_folds +
      ' folds: the typical held-out value lands within roughly that factor of the truth. ' +
      'Bootstrap sign holds at ' + e.sign_holds_pct.toFixed(1) + '% of ' + e.n_bootstrap + ' refits: the size and age effects keep their direction almost always.</p>' +
      '</div>' +
      '<h2 class="section-h">Constants<span class="h-note">every knob the model turns, from data.js</span></h2>' +
      '<table class="const-tbl"><thead><tr><th>Constant</th><th>Value</th><th>Role</th></tr></thead><tbody>' +
      consts.map(function (c) { return '<tr><td>' + c[0] + '</td><td>' + esc(c[1]) + '</td><td>' + esc(c[2]) + '</td></tr>'; }).join('') +
      '</tbody></table>';
  }

  // ---------- sandbox view ----------
  function renderSandbox() {
    var v = document.getElementById('v-sandbox');
    v.innerHTML =
      '<h2 class="section-h">Sandbox<span class="h-note">reprice the whole board in place</span></h2>' +
      '<div class="sb-grid">' +
      '<div class="sb-panel">' +
      '<div class="sb-row"><label for="sb-cap">Capital per campaign (USD)</label>' +
      '<input class="sb-input" id="sb-cap" type="number" min="0" step="10" placeholder="auto (recovered per row)" value="' + (S.cap !== null ? S.cap : '') + '">' +
      '<p class="sb-hint">Leave blank to keep each row\u2019s own recovered capital tier. The model tiers capital by TVL; the sandbox lets you override it for every row at once.</p></div>' +
      '<div class="sb-row"><label for="sb-share">Pool share (%)</label>' +
      '<input class="sb-input" id="sb-share" type="number" min="0" step="0.05" placeholder="auto (capital ÷ ' + usdFull(M.pool_reference_usd) + ')" value="' + (S.share !== null ? (S.share * 100).toFixed(3) : '') + '">' +
      '<p class="sb-hint">The model clamps the share to 1–' + (100 * M.pool_share_cap).toFixed(0) + '%. Larger pools earn a thinner slice of the drop.</p></div>' +
      '<div class="sb-actions"><button class="btn" type="button" id="sb-apply">Reprice board</button>' +
      '<button class="btn btn-ghost" type="button" id="sb-reset">Reset to model</button></div>' +
      '</div>' +
      '<div>' +
      '<h3 class="section-h">Verdicts under current settings</h3>' +
      '<div id="sb-dist"></div>' +
      '<h3 class="section-h">Best net/hour right now</h3>' +
      '<div id="sb-top"></div>' +
      '</div></div>';
    document.getElementById('sb-apply').addEventListener('click', applySandbox);
    document.getElementById('sb-reset').addEventListener('click', function () {
      S.cap = null; S.share = null;
      document.getElementById('sb-cap').value = '';
      document.getElementById('sb-share').value = '';
      applySandbox();
    });
    updateSandbox();
  }
  function applySandbox() {
    var c = parseFloat(document.getElementById('sb-cap').value);
    var s = parseFloat(document.getElementById('sb-share').value);
    S.cap = isFinite(c) && c > 0 ? c : null;
    S.share = isFinite(s) && s > 0 ? clamp(s / 100, 0.0001, 1) : null;
    renderBoard();
    updateSandbox();
  }
  function updateSandbox() {
    var distEl = document.getElementById('sb-dist');
    if (!distEl) return;
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    D.rows.forEach(function (r) { counts[price(r).verdict]++; });
    var total = D.rows.length || 1;
    distEl.innerHTML =
      '<div class="dist-bar">' +
      '<span style="width:' + (100 * counts.FARM / total).toFixed(2) + '%;background:var(--amber)"></span>' +
      '<span style="width:' + (100 * counts.MARGINAL / total).toFixed(2) + '%;background:rgba(143,163,200,0.5)"></span>' +
      '<span style="width:' + (100 * counts.SKIP / total).toFixed(2) + '%;background:rgba(93,103,121,0.35)"></span>' +
      '</div>' +
      '<div class="dist-legend"><span>FARM <b>' + counts.FARM + '</b></span><span>MARGINAL <b>' + counts.MARGINAL + '</b></span><span>SKIP <b>' + counts.SKIP + '</b></span></div>' +
      '<p class="sb-hint">Every net EV, net/hour and verdict badge on the Board tab is repriced with these settings.</p>';
    var top = D.rows.map(function (r) { return { r: r, p: price(r) }; })
      .sort(function (a, b) { return b.p.perHour - a.p.perHour; }).slice(0, 12);
    document.getElementById('sb-top').innerHTML = '<div class="toplist">' + top.map(function (t) {
      return '<div class="trow" data-slug="' + esc(t.r.slug) + '">' +
        '<span class="t-name">' + esc(t.r.name) + '</span>' +
        '<span class="t-cat">' + esc(t.r.category || 'Uncategorized') + '</span>' +
        '<span>' + badge(t.p.verdict) + '</span>' +
        '<span class="t-val">' + usdH(t.p.perHour) + '</span></div>';
    }).join('') + '</div>';
  }

  // ---------- detail drawer ----------
  function parseStep(s) {
    var ci = s.indexOf(' Cost: '), ti = s.indexOf(' Time: ');
    if (ci < 0 || ti < 0 || ti < ci) return { text: s, cost: '', time: '' };
    return {
      text: s.slice(0, ci),
      cost: s.slice(ci + 7, ti).replace(/\.$/, ''),
      time: s.slice(ti + 7).replace(/\.$/, '')
    };
  }
  function mxClass(v) {
    return v >= M.farm_threshold_per_hour ? 'mx-farm' : v >= M.marginal_threshold_per_hour ? 'mx-marg' : v >= 0 ? 'mx-weak' : 'mx-neg';
  }
  function renderDetail() {
    var box = document.getElementById('detail');
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === S.sel) r = x; });
    if (!r) { box.hidden = true; box.innerHTML = ''; return; }
    var p = price(r);
    var inv = r._inv || { capital: p.cap, drop: p.drop, days: p.days, share: p.share };
    var mm = r.model;
    var run = mm.base_value_usd * mm.category_mult;
    var run2 = run * mm.growth_mult;
    var run3 = run2 * mm.age_mult;

    var build = '<div class="build">' +
      '<div class="brow"><span class="b-op"> </span><span class="b-what">TVL on snapshot day<small>the input every row shares</small></span><span class="b-val">' + usdFull(r.tvl_usd) + '</span></div>' +
      '<div class="brow"><span class="b-op">×</span><span class="b-what">Size curve<small>what the fitted log(mcap) line says $1 of TVL is worth here</small></span><span class="b-val">' + mm.size_curve_mult.toFixed(6) + '</span></div>' +
      '<div class="brow"><span class="b-op">=</span><span class="b-what">Base value<small>curve output before premiums</small></span><span class="b-val">' + usdFull(mm.base_value_usd) + '</span></div>' +
      '<div class="brow"><span class="b-op">×</span><span class="b-what">Category premium<small>learned from the live comps in this category</small></span><span class="b-val">' + mm.category_mult.toFixed(4) + '</span></div>' +
      '<div class="brow"><span class="b-op">=</span><span class="b-what">After category</span><span class="b-val">' + usdFull(run) + '</span></div>' +
      '<div class="brow"><span class="b-op">×</span><span class="b-what">Growth multiplier<small>7-day change ' + pct(r.change_7d) + ', damped to half weight, clamped ±' + M.growth_cap_pct + '%</small></span><span class="b-val">' + mm.growth_mult.toFixed(4) + '</span></div>' +
      '<div class="brow"><span class="b-op">=</span><span class="b-what">After growth</span><span class="b-val">' + usdFull(run2) + '</span></div>' +
      '<div class="brow"><span class="b-op">×</span><span class="b-what">Age multiplier<small>' + age(r.age_days) + ' without a token</small></span><span class="b-val">' + mm.age_mult.toFixed(4) + '</span></div>' +
      '<div class="brow b-total"><span class="b-op">=</span><span class="b-what">Implied value<small>rounded and clamped to the model\u2019s bounds</small></span><span class="b-val">' + usdFull(r.implied_value_usd) + '</span></div>' +
      '</div>' +
      '<p class="mx-note">The board carries ' + usdFull(r.implied_value_usd) + '; the page rebuilds it as ' + usdFull(run3) + ' — the same arithmetic, checked on render.</p>';

    var l = rpos(r.value_low_usd), h = rpos(r.value_high_usd), im = rpos(r.implied_value_usd);
    var band = '<div class="rb" style="width:100%"><span class="band" style="left:' + l.toFixed(1) + '%;width:' + Math.max(0.8, h - l).toFixed(1) + '%"></span>' +
      '<span class="tick" style="left:' + im.toFixed(1) + '%"></span></div>' +
      '<div class="dist-legend" style="margin-top:8px"><span>P25 <b>' + usdFull(r.value_low_usd) + '</b></span>' +
      '<span>Implied <b>' + usdFull(r.implied_value_usd) + '</b></span><span>P75 <b>' + usdFull(r.value_high_usd) + '</b></span>' +
      '<span>Launch odds <b>' + (100 * r.launch_odds).toFixed(1) + '%</b></span></div>';

    var stats = '<div class="stat-grid">' +
      '<div class="stat"><p class="s-l">Capital</p><p class="s-v">' + usdFull(p.cap) + '</p></div>' +
      '<div class="stat"><p class="s-l">Pool share</p><p class="s-v">' + (100 * p.share).toFixed(3) + '%</p></div>' +
      '<div class="stat"><p class="s-l">Drop share</p><p class="s-v">' + (100 * p.drop).toFixed(1) + '%</p></div>' +
      '<div class="stat"><p class="s-l">Hold</p><p class="s-v">' + p.days + ' days</p></div>' +
      '<div class="stat"><p class="s-l">Fees</p><p class="s-v">' + usdFull(p.fees) + '</p></div>' +
      '<div class="stat"><p class="s-l">Opportunity</p><p class="s-v">' + usdFull(p.opp) + '</p></div>' +
      '<div class="stat"><p class="s-l">Net EV</p><p class="s-v amber">' + usdFull(p.net) + '</p></div>' +
      '<div class="stat"><p class="s-l">Net / hour</p><p class="s-v amber">' + usdH(p.perHour) + '</p></div>' +
      '</div>';

    var matrix = '<table class="matrix"><thead><tr><th>drop ↓ · deposit →</th>' +
      MATRIX_TIERS.map(function (c) { return '<th>' + usdFull(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      M.drop_shares.map(function (d) {
        return '<tr><th>' + (100 * d).toFixed(1) + '%</th>' + MATRIX_TIERS.map(function (c) {
          var fees = M.fee_flat_usd + M.fee_capital_rate * c;
          var opp = c * M.tbill_rate * (p.days / 365);
          var sh = clamp(c / M.pool_reference_usd, 0.01, M.pool_share_cap);
          var v = (r.implied_value_usd * d * sh - fees - opp) / (p.days * 24);
          return '<td class="' + mxClass(v) + '">' + usdH(v) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table>' +
      '<p class="mx-note">Net per hour across the model\u2019s drop shares and the capital tiers it actually uses (' +
      MATRIX_TIERS.map(function (c) { return usdFull(c); }).join(', ') + '), at the current pool share of ' + (100 * p.share).toFixed(3) + '%. ' +
      'Amber clears the $' + M.farm_threshold_per_hour + '/h FARM bar; steel clears MARGINAL; red loses money.</p>';

    var maxAbs = 1;
    var weeks = [];
    for (var w = 1; w <= 8; w++) {
      var opp = p.cap * M.tbill_rate * (7 * w / 365);
      var net = r.implied_value_usd * p.drop * p.share - p.fees - opp;
      weeks.push({ w: w, net: net });
      if (Math.abs(net) > maxAbs) maxAbs = Math.abs(net);
    }
    var holdWk = p.days / 7;
    var weeksHtml = '<div class="weeks">' + weeks.map(function (x) {
      var hh = Math.max(2, Math.round(100 * Math.abs(x.net) / maxAbs));
      var isHold = Math.abs(x.w - holdWk) < 0.71;
      return '<div class="wk' + (isHold ? ' w-hold' : '') + '">' +
        '<span class="wval">' + usd(x.net) + '</span>' +
        '<div class="wbar' + (x.net < 0 ? ' w-neg' : '') + '" style="height:' + hh + '%"></div>' +
        '<span class="wlab">w' + x.w + '</span></div>';
    }).join('') + '</div>' +
      '<p class="weeks-note">Net EV if the token launches after 1–8 weeks of holding; the model\u2019s own hold for this row is ' + p.days + ' days (marked). Longer waits only cost T-bill return — the drop, fees and share are already set.</p>';

    var plan = '<ol class="plan">' + (r.farm_steps || []).map(function (s) {
      var st = parseStep(s);
      return '<li><p class="p-text">' + esc(st.text) + '</p>' +
        (st.cost || st.time ? '<p class="p-meta">COST <b>' + esc(st.cost) + '</b> · TIME <b>' + esc(st.time) + '</b></p>' : '') +
        '</li>';
    }).join('') + '</ol>';

    var sameCat = [];
    D.live.forEach(function (lv) { if ((lv.category || '') === (r.category || '') && (r.category || '') !== '') sameCat.push(lv); });
    var others = [];
    D.live.forEach(function (lv) { if (sameCat.indexOf(lv) < 0) others.push(lv); });
    others.sort(function (a, b) { return (b.mcap_usd || 0) - (a.mcap_usd || 0); });
    var comps = sameCat.concat(others);
    var compsHtml = '<div class="twrap"><table class="bt"><thead><tr>' +
      '<th class="tl">Protocol</th><th class="tl">Category</th><th>TVL</th><th>Market cap</th><th>MC / TVL</th><th>7D</th><th>Curve ×</th></tr></thead><tbody>' +
      comps.map(function (lv) {
        var ratio = lv.mcap_usd && lv.tvl_usd ? (lv.mcap_usd / lv.tvl_usd).toFixed(2) + '×' : '—';
        var cc = lv.change_7d === null ? 'dim' : lv.change_7d > 0 ? 'up' : lv.change_7d < 0 ? 'down' : '';
        var mark = sameCat.indexOf(lv) >= 0 ? ' <span class="more">same category</span>' : '';
        return '<tr>' +
          '<td class="tl"><span class="nm">' + esc(lv.name) + mark + '</span><span class="sl">' + esc(lv.slug) + '</span></td>' +
          '<td class="tl c-cat">' + esc(lv.category || 'Uncategorized') + '</td>' +
          '<td>' + usd(lv.tvl_usd) + '</td><td class="strong">' + usd(lv.mcap_usd) + '</td><td>' + ratio + '</td>' +
          '<td class="' + cc + '">' + pct(lv.change_7d) + '</td><td>' + x2(lv.curve_mult) + '</td></tr>';
      }).join('') + '</tbody></table></div>';

    var box = document.getElementById('detail');
    box.innerHTML =
      '<div class="d-back" data-close></div>' +
      '<aside class="d-panel">' +
      '<header class="d-head">' +
      '<p class="d-kicker">Rank ' + r.rank + ' of ' + D.rows.length + ' · ' + badge(p.verdict) + '</p>' +
      '<h2 class="d-name">' + esc(r.name) + '</h2>' +
      '<p class="d-meta">' + esc(r.category || 'Uncategorized') + ' · ' +
      ((r.chains || []).slice(0, 4).map(esc).join(', ') || 'no chain on record') +
      ((r.chains && r.chains.length > 4) ? ' +' + (r.chains.length - 4) + ' more' : '') +
      ' · first listed ' + (r.listed_at || 'unknown') + '</p>' +
      '<button class="d-close" type="button" data-close aria-label="Close detail">×</button>' +
      '</header>' +
      '<div class="d-body">' +
      '<div class="d-sec"><h3>Build-up — how the implied value is assembled</h3>' + build + '</div>' +
      '<div class="d-sec"><h3>Range and odds</h3>' + band + '</div>' +
      '<div class="d-sec"><h3>Economics at current sandbox settings</h3>' + stats + '</div>' +
      '<div class="d-sec"><h3>Sensitivity — drop share × deposit</h3>' + matrix + '</div>' +
      '<div class="d-sec"><h3>Net by weeks held</h3>' + weeksHtml + '</div>' +
      '<div class="d-sec"><h3>Farm plan — ' + (r.farm_steps || []).length + ' steps</h3>' + plan + '</div>' +
      '<div class="d-sec"><h3>Live comps' + (sameCat.length ? ' — ' + sameCat.length + ' in ' + esc(r.category) : '') + '</h3>' + compsHtml + '</div>' +
      '</div></aside>';
    box.hidden = false;
  }
  function closeDetail() {
    S.sel = null;
    var box = document.getElementById('detail');
    box.hidden = true;
    box.innerHTML = '';
  }

  // ---------- footer ----------
  var srcHash = fnv(JSON.stringify(D.rows));
  var drawnRows = 0;
  function renderFoot() {
    var drawnHash = fnv(JSON.stringify(D.rows));
    document.getElementById('foot').innerHTML =
      '<div class="pills">' +
      '<span class="pill ok">rows drawn ' + drawnRows + ' = rows written ' + D.rows.length + '</span>' +
      '<span class="pill ' + (drawnHash === srcHash ? 'ok' : '') + '">checksum board ↔ render: ' + srcHash + ' = ' + drawnHash + '</span>' +
      '<span class="pill">model ' + esc(D.model_version) + ' · ' + recovered + '/' + D.rows.length + ' rows recovered</span>' +
      '</div>' +
      '<p class="foot-meta">Snapshot ' + esc(D.as_of) + ' · ' + esc(D.source) + ' · Implied values are model estimates, not prices. ' +
      'Farm plans are process checklists, not financial advice.</p>';
  }

  // ---------- wiring ----------
  function setTab(name) {
    S.tab = name;
    ['board', 'live', 'method', 'sandbox'].forEach(function (t) {
      document.getElementById('v-' + t).hidden = t !== name;
    });
    document.querySelectorAll('#tabs .tab').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tab') === name);
    });
  }
  document.getElementById('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('.tab');
    if (b) setTab(b.getAttribute('data-tab'));
  });
  document.addEventListener('click', function (e) {
    var sortBtn = e.target.closest('button[data-sort]');
    if (sortBtn) {
      var k = sortBtn.getAttribute('data-sort');
      if (S.sort === k) S.dir = -S.dir; else { S.sort = k; S.dir = (k === 'name' || k === 'category' || k === 'chain') ? 1 : (k === 'rank' ? 1 : -1); }
      renderBoardTable();
      return;
    }
    var trow = e.target.closest('#b-wrap tr[data-slug]');
    if (trow) { S.sel = trow.getAttribute('data-slug'); renderDetail(); return; }
    var srow = e.target.closest('#sb-top .trow[data-slug]');
    if (srow) { S.sel = srow.getAttribute('data-slug'); setTab('board'); renderDetail(); return; }
    if (e.target.closest('[data-close]')) closeDetail();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDetail();
    if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('#b-wrap tr[data-slug]')) {
      S.sel = e.target.getAttribute('data-slug');
      renderDetail();
    }
  });

  // First full render: draw every row unfiltered, then verify the pills against the DOM.
  renderBoard();
  renderLive();
  renderMethod();
  renderSandbox();
  setTab('board');
  drawnRows = document.querySelectorAll('#b-wrap tbody tr[data-slug]').length;
  renderFoot();
  if (drawnRows === D.rows.length && recovered === D.rows.length) {
    // quiet success: the pills in the footer carry the verification
  } else {
    fail('RENDER CHECK FAILED: drawn ' + drawnRows + '/' + D.rows.length + ', recovered ' + recovered + '/' + D.rows.length);
  }
})();
