// Token Launch Radar dashboard (radar-3).
// Static page: it renders window.RADAR, the data file main.ts writes next to
// dashboard/ from the sealed snapshot. Nothing is fetched; every figure on
// screen comes from that one file, and the detail view recomputes each row
// from the row's own inputs to check the board's arithmetic in the open.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var root = document.getElementById('board');
  if (!DATA || !root) return;

  var view = { q: '', category: 'all', tab: 'board', sort: 'implied', dir: -1, slug: null };

  // ---------- formatting ----------
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function chainText(r) {
    return r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
  }

  // ---------- the model, restated for the page ----------
  // A row's implied value is its TVL times the row's effective multiple (the
  // fitted size curve at that TVL, adjusted by the row's peer family) times a
  // growth multiplier and a maturity multiplier. The detail view reruns this
  // exact arithmetic and compares it with the value board.json carries.
  function recompute(row) {
    var m = DATA.model;
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(m.growth_cap, Math.max(m.growth_floor, g));
    var growthMult = 1 + (g / 100) * m.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var maturityMult = m.maturity_floor +
      (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * growthMult * maturityMult));
  }

  // The row's launch odds, recomputed from the published odds fit: the family
  // adjustment falls out of the row's own effective multiple and the printed
  // size curve, and the logistic runs on the coefficients data.js carries.
  function recomputeOdds(row) {
    var o = DATA.odds;
    var f = DATA.fit;
    if (!o || !f) return null;
    var m = DATA.model;
    var curve = Math.exp(f.intercept + f.slope * Math.log(Math.max(1, row.tvl_usd)));
    var adj = curve > 0 ? (row.base_multiple * row.tvl_usd) / curve : 1;
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(m.growth_cap, Math.max(m.growth_floor, g)) / 100;
    var feats = [Math.log(Math.max(1, row.tvl_usd)), Math.log(adj), g];
    var s = o.coefficients[0];
    for (var j = 0; j < feats.length; j++) {
      s += o.coefficients[j + 1] * ((feats[j] - o.feature_means[j]) / o.feature_sds[j]);
    }
    return 1 / (1 + Math.exp(-s));
  }
  function oddsText(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Math.round(n * 100) + '%';
  }

  // ---------- filtering and sorting ----------
  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (!q) return true;
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function sortRows(list) {
    var key = view.sort, dir = view.dir;
    var val = {
      implied: function (r) { return r.implied_value_usd; },
      name: function (r) { return r.name.toLowerCase(); },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
      age: function (r) { return r.age_days === null ? Infinity : r.age_days; },
      odds: function (r) { return r.launch_odds; }
    }[key];
    return list.slice().sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // ---------- hash state ----------
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('q')) view.q = p.get('q');
    if (p.get('category')) view.category = p.get('category');
    if (p.get('p')) view.slug = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (view.q) p.set('q', view.q);
    if (view.category !== 'all') p.set('category', view.category);
    if (view.slug) p.set('p', view.slug);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  // ---------- sections ----------
  function headerHtml() {
    return '<header class="masthead">' +
      '<div class="brandmark"><span class="dot"></span><span class="brandname">Token Radar</span></div>' +
      '<div class="mastmeta"><span>Snapshot ' + esc(DATA.as_of) + '</span>' +
      '<span>DefiLlama protocol index</span>' +
      '<span>' + esc(DATA.model_version) + ' model</span></div></header>';
  }

  function ledeHtml() {
    var fit = DATA.fit;
    var facts = [
      ['Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size],
      ['Pre-token rows scored', String(DATA.board_size)],
      ['Early rows below the floor', String(DATA.early_size)],
      ['Live-token protocols set aside', String(DATA.live_size)]
    ];
    if (fit) facts.push(['Tokenized peers fitted', String(fit.peer_count)]);
    if (DATA.odds) facts.push(['Odds model, cross-validated AUC', DATA.odds.cross_validated.auc.toFixed(2)]);
    var factsHtml = facts.map(function (f) {
      return '<div class="factrow"><span>' + esc(f[0]) + '</span><b>' + esc(f[1]) + '</b></div>';
    }).join('');
    return '<section class="lede"><div class="lede-copy">' +
      '<h1>' + DATA.watchlist_size + ' watchlist protocols, ranked by implied value</h1>' +
      '<p>The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) +
      'M of TVL and no token on record. The early radar adds ' + DATA.early_size +
      ' pre-token protocols below that floor. Implied value is a model, not a promise.</p></div>' +
      '<div class="facts">' + factsHtml + '</div></section>';
  }

  function controlsHtml(count) {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var opts = cats.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === view.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '<div class="toolbar">' +
      '<div class="tool"><label for="q">Search</label>' +
      '<input type="search" id="q" placeholder="Search name, category or chain" value="' + esc(view.q) + '"></div>' +
      '<div class="tool"><label for="category">Category</label>' +
      '<select id="category"><option value="all">All categories</option>' + opts + '</select></div>' +
      '<div class="tool"><span class="tool-label">Token status</span><div class="seg">' +
      '<button type="button" id="tab-board" class="' + (view.tab === 'board' ? 'on' : '') + '">Pre-token</button>' +
      '<button type="button" id="tab-live" class="' + (view.tab === 'live' ? 'on' : '') + '">Live token</button>' +
      '</div></div>' +
      '<span class="rowcount">' + (view.tab === 'board' ? count + ' rows shown' : DATA.live.length + ' live-token protocols') + '</span>' +
      '</div>';
  }

  function thHtml(key, label) {
    var arrow = view.sort === key ? (view.dir < 0 ? ' v' : ' ^') : '';
    return '<th scope="col"><button type="button" class="thbtn" data-sort="' + key + '">' + label + arrow + '</button></th>';
  }

  function boardHtml() {
    var list = sortRows(visibleRows());
    if (!list.length) {
      return '<div class="sheet"><div class="blank">' +
        '<h2>No protocol matches that filter</h2>' +
        '<p>Clear the search or pick another category to see the board again.</p>' +
        '<button type="button" class="btn primary" id="clear-filters">Clear filters</button>' +
        '</div></div>';
    }
    var top = list[0].implied_value_usd || 1;
    var body = list.map(function (r) {
      var g = r.change_7d;
      var gcls = g === null ? '' : g >= 0 ? 'up' : 'down';
      var width = Math.max(3, Math.round((r.implied_value_usd / top) * 100));
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0" class="' + (view.slug === r.slug ? 'sel' : '') + '">' +
        '<td class="n">' + r.rank + '</td>' +
        '<td><div class="pname"><b>' + esc(r.name) + '</b>' +
        '<span class="dim">' + esc(r.category || 'Other') + ' on ' + esc(chainText(r)) + '</span></div></td>' +
        '<td class="n">' + money(r.tvl_usd) + '</td>' +
        '<td class="n ' + gcls + '">' + pct(g) + '</td>' +
        '<td class="n">' + ageText(r.age_days) + '</td>' +
        '<td><div class="ival"><div class="track"><i style="width:' + width + '%"></i></div>' +
        '<div><span class="n">' + money(r.implied_value_usd) + '</span>' +
        '<span class="dim range">' + money(r.value_low_usd) + ' – ' + money(r.value_high_usd) + '</span></div></div></td>' +
        '<td class="n">' + oddsText(r.launch_odds) + '</td>' +
        '<td><span class="pill">no token</span></td></tr>';
    }).join('');
    return '<div class="sheet"><div class="scroll"><table>' +
      '<caption>Pre-token protocols, strongest implied value first. Odds are the fitted chance a launch clears the peer-median value-to-TVL bar. Select a row for its model and farm plan.</caption>' +
      '<thead><tr>' + thHtml('implied', 'Rank') + thHtml('name', 'Protocol') + thHtml('tvl', 'TVL') +
      thHtml('growth', '7d') + thHtml('age', 'Age') + thHtml('implied', 'Implied value') +
      thHtml('odds', 'Odds') +
      '<th scope="col">Token</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
  }

  function liveHtml() {
    var body = DATA.live.map(function (r) {
      var g = r.change_7d;
      var gcls = g !== null && g >= 0 ? 'up' : 'down';
      return '<tr><td class="n">live</td>' +
        '<td><div class="pname"><b>' + esc(r.name) + '</b>' +
        '<span class="dim">' + esc(r.category || 'Other') + ' on ' + esc(chainText(r)) + '</span></div></td>' +
        '<td class="n">' + money(r.tvl_usd) + '</td>' +
        '<td class="n ' + gcls + '">' + pct(g) + '</td>' +
        '<td class="n">' + money(r.mcap_usd) + '</td>' +
        '<td><span class="pill">already trades</span></td></tr>';
    }).join('');
    return '<div class="sheet"><div class="scroll"><table>' +
      '<caption>Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.</caption>' +
      '<thead><tr><th scope="col">Status</th><th scope="col">Protocol</th><th scope="col">TVL</th>' +
      '<th scope="col">7d</th><th scope="col">Market cap</th><th scope="col">Token</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div></div>';
  }

  function chipHtml(label, mult, peers) {
    return '<span class="tag">' + esc(label) + ' x' + mult.toFixed(2) +
      (peers ? ' (' + peers + ' peers)' : '') + '</span>';
  }

  function modelHtml() {
    var m = DATA.model;
    var f = DATA.fit;
    if (!f) return '';
    var catNames = Object.keys(f.category_adjustments).sort(function (a, b) {
      return f.category_adjustments[b] - f.category_adjustments[a];
    });
    var grpNames = Object.keys(f.group_adjustments).sort(function (a, b) {
      return f.group_adjustments[b] - f.group_adjustments[a];
    });
    var catChips = catNames.map(function (c) {
      return chipHtml(c, f.category_adjustments[c], (f.category_peers || {})[c]);
    }).join('');
    var grpChips = grpNames.map(function (g) {
      return chipHtml(g, f.group_adjustments[g], null);
    }).join('');
    var formula = 'implied = round( exp(' + f.intercept.toFixed(4) + ' + ' + f.slope.toFixed(4) +
      ' x ln(tvl_usd)) x family adjustment x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap +
      ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days +
      ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )';
    return '<section class="sheet modelbox">' +
      '<h2>How implied value is computed</h2>' +
      '<p class="dim">The multiple is not a constant. It is fitted from the ' + f.peer_count +
      ' protocols in this same snapshot that already trade a token: a least-squares fit of log(market cap) on log(TVL). ' +
      'Value grows slower than TVL (slope ' + f.slope.toFixed(2) + '), so a flat multiple would overvalue the largest protocols; ' +
      'the peers median market cap is ' + f.global_median_ratio.toFixed(2) + 'x TVL. Each category is then adjusted by its own peers ' +
      'median residual, shrunk toward the curve when peers are few, and thin categories fall back to a peer group. ' +
      'No protocol name is special-cased, and no row is hand-picked.</p>' +
      '<div class="formula">' + esc(formula) + '</div>' +
      '<p class="dim">Category adjustments (multiplier on the curve):</p>' +
      '<div class="tags">' + catChips + '</div>' +
      '<p class="dim">Peer-group fallbacks for thin categories:</p>' +
      '<div class="tags">' + grpChips + '</div>' +
      '<p class="dim">The range on each row is the interquartile spread of its own peer family residuals around the curve: ' +
      'half of comparable launches landed inside it. TVL and seven-day growth come from the snapshot. Age is the time since ' +
      'the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' +
      m.unknown_age_days + ' days. The early radar is every pre-token protocol below the watchlist floor, by TVL, ' +
      'and the live-token protocols are set aside with their market caps shown.</p>' + oddsHtml() + '</section>';
  }

  function oddsHtml() {
    var o = DATA.odds;
    if (!o) return '';
    var c = o.coefficients;
    var formula = 'odds = logistic(' + c[0].toFixed(2) + ' ' +
      (c[1] >= 0 ? '+ ' : '- ') + Math.abs(c[1]).toFixed(2) + ' x z(ln tvl) ' +
      (c[2] >= 0 ? '+ ' : '- ') + Math.abs(c[2]).toFixed(2) + ' x z(ln family adjustment) ' +
      (c[3] >= 0 ? '+ ' : '- ') + Math.abs(c[3]).toFixed(2) + ' x z(growth))';
    return '<h2>Launch odds, fitted and cross-checked</h2>' +
      '<p class="dim">Each row also carries the odds that its launch clears the bar the peers set: a market cap of at ' +
      'least ' + o.threshold_ratio.toFixed(2) + 'x TVL, the median strength of the ' + o.peer_count +
      ' tokenized peers (half of them cleared it). A logistic regression on size, family strength and seven-day ' +
      'growth fits those odds. Size pulls against the bar — the fitted curve already says value grows slower than ' +
      'TVL — so the largest protocols carry the highest implied values and the lowest odds, and a smaller protocol ' +
      'in a strong family can be the likelier launch. Age is not an odds feature: tested, it scored worse out of sample.</p>' +
      '<div class="formula">' + esc(formula) + '</div>' +
      '<p class="dim">Measured skill, not asserted: in-sample AUC ' + o.in_sample.auc.toFixed(2) +
      ' and Brier ' + o.in_sample.brier.toFixed(2) + '; five-fold cross-validation, with the curve, the adjustments, ' +
      'the bar and the regression all refit on each fold\u2019s training peers alone, AUC ' + o.cross_validated.auc.toFixed(2) +
      ' and Brier ' + o.cross_validated.brier.toFixed(2) + '; and a walk-forward over listing dates, each later block ' +
      'scored by a model that had seen only earlier launches, AUC ' + o.walk_forward.auc.toFixed(2) +
      ' and Brier ' + o.walk_forward.brier.toFixed(2) + ' over ' + o.walk_forward.tested +
      ' held-out launches. The out-of-sample rows are the ones to lean on.</p>';
  }

  // ---------- detail drawer ----------
  var drawer = document.createElement('dialog');
  drawer.className = 'drawer';
  drawer.setAttribute('aria-labelledby', 'drawer-title');
  drawer.addEventListener('close', function () { view.slug = null; writeHash(); });

  function stepHtml(s) {
    var at = s.indexOf(' Cost: ');
    var action = at >= 0 ? s.slice(0, at) : s;
    var tail = at >= 0 ? s.slice(at + 1) : '';
    return '<li><b>' + esc(action) + '</b>' + (tail ? '<span class="cost">' + esc(tail) + '</span>' : '') + '</li>';
  }

  function openDetail(slug) {
    var row = null;
    DATA.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) return;
    view.slug = slug;
    writeHash();
    var check = recompute(row);
    var verdict = check === row.implied_value_usd
      ? ', the same number board.json carries.'
      : ', which differs from the board: the data would be stale.';
    var oddsCheck = recomputeOdds(row);
    var oddsVerdict = oddsCheck === null
      ? ''
      : Math.abs(oddsCheck - row.launch_odds) < 0.001
        ? ' The page recomputes its launch odds as ' + oddsText(oddsCheck) + ', the same figure data.js carries.'
        : ' The page recomputes its launch odds as ' + oddsText(oddsCheck) + ', which differs from data.js: the data would be stale.';
    var lines = [
      ['TVL', money(row.tvl_usd)],
      ['Seven-day growth', pct(row.change_7d)],
      ['Age with no token', ageText(row.age_days)],
      ['Effective multiple from the peer fit', row.base_multiple.toFixed(4) + 'x TVL'],
      ['Growth multiplier', String(row.growth_multiplier)],
      ['Maturity multiplier', String(row.maturity_multiplier)],
      ['Implied value', money(row.implied_value_usd)],
      ['Peer-family range', money(row.value_low_usd) + ' – ' + money(row.value_high_usd)],
      ['Tokenized peers in family', String(row.peer_count)],
      ['Launch odds', oddsText(row.launch_odds)]
    ];
    var linesHtml = lines.map(function (ln) {
      return '<div><span>' + esc(ln[0]) + '</span><b class="n">' + esc(ln[1]) + '</b></div>';
    }).join('');
    var stepsHtml = (row.farm_steps || []).map(stepHtml).join('');
    drawer.innerHTML =
      '<div class="drawer-head"><div>' +
      '<span class="brandname">Rank ' + row.rank + ' of ' + DATA.board_size + '</span>' +
      '<h2 id="drawer-title">' + esc(row.name) + '</h2>' +
      '<p class="dim">' + esc(row.category || 'Other') + ' on ' +
      esc(row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + '</p></div>' +
      '<button type="button" class="btn" id="drawer-close">Close</button></div>' +
      '<section class="drawer-sec"><h3>Implied value</h3>' +
      '<div class="eq">' + linesHtml + '</div>' +
      '<p class="dim">Model ' + esc(DATA.model_version) + ': the same function scores every protocol. ' +
      'The page recomputes this row as ' + money(check) + verdict +
      ' Launch odds are the fitted chance its token reaches at least the peer-median ' +
      (DATA.odds ? DATA.odds.threshold_ratio.toFixed(2) : '') + 'x TVL at launch.' + oddsVerdict +
      ' This is an estimate, not a price.</p></section>' +
      '<section class="drawer-sec"><h3>Farm plan</h3><ol class="steps">' + stepsHtml + '</ol></section>';
    var closeBtn = drawer.querySelector('#drawer-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { drawer.close(); });
    if (typeof drawer.showModal === 'function') {
      if (!drawer.open) drawer.showModal();
    } else {
      drawer.setAttribute('open', '');
    }
  }

  // ---------- render + events ----------
  function render() {
    var count = visibleRows().length;
    var html = '<div class="wrap">' + headerHtml() + ledeHtml() + controlsHtml(count) +
      (view.tab === 'board' ? boardHtml() : liveHtml()) +
      (view.tab === 'board' ? modelHtml() : '') + '</div>';
    root.innerHTML = html;
    root.setAttribute('aria-busy', 'false');
    if (!drawer.isConnected) root.appendChild(drawer);

    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () {
      view.q = q.value; writeHash();
      var pos = q.selectionStart;
      render();
      var q2 = document.getElementById('q');
      if (q2) { q2.focus(); try { q2.setSelectionRange(pos, pos); } catch (e) { /* noop */ } }
    });
    var sel = document.getElementById('category');
    if (sel) sel.addEventListener('change', function () { view.category = sel.value; writeHash(); render(); });
    var tb = document.getElementById('tab-board');
    if (tb) tb.addEventListener('click', function () { view.tab = 'board'; render(); });
    var tl = document.getElementById('tab-live');
    if (tl) tl.addEventListener('click', function () { view.tab = 'live'; render(); });
    var cf = document.getElementById('clear-filters');
    if (cf) cf.addEventListener('click', function () { view.q = ''; view.category = 'all'; writeHash(); render(); });
    Array.prototype.forEach.call(root.querySelectorAll('.thbtn'), function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (view.sort === key) view.dir = -view.dir;
        else { view.sort = key; view.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll('tr[data-slug]'), function (tr) {
      var open = function () { openDetail(tr.getAttribute('data-slug')); };
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    if (view.slug) openDetail(view.slug);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && drawer.open) drawer.close();
  });
})();
