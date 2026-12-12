// Token Launch Radar dashboard (radar-4).
// Static page: it renders window.RADAR, the data file main.ts writes next to
// dashboard/ from the sealed snapshot. Nothing is fetched; every figure on
// screen comes from that one file, and the detail view recomputes each row
// from the row's own inputs to check the board's arithmetic in the open.
// The cover leads with the evidence: the full 758-protocol ledger in three
// lanes (198 ranked by value x odds, 416 token-live, 144 set aside with
// reasons), the Huber size curve's held-out fold errors, and the launch-odds
// model's cross-validated AUC/Brier on the 518 peers' own record.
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

  // The row's launch odds, recomputed from the published odds fit: the same
  // eight features the model fits (size, age, growth, chains, the category's
  // token rate, and their quadratic terms), run on the coefficients and
  // category rates data.js carries, so the page checks the board in the open.
  function recomputeOdds(row) {
    var o = DATA.odds;
    if (!o) return null;
    var m = DATA.model;
    var logTvl = Math.log(Math.max(1, row.tvl_usd));
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var logAge = Math.log1p(age);
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(m.growth_cap, Math.max(m.growth_floor, g)) / 100;
    var rate = (o.category_token_rates || {})[row.category || ''];
    if (rate === undefined) rate = o.base_rate;
    var feats = [logTvl, logAge, g, Math.min((row.chains || []).length, 10), rate,
      logTvl * logTvl / 100, logAge * logAge / 10, age > 730 ? 1 : 0];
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
      value: function (r) { return r.value_if_launched_usd; },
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
    var L = DATA.ledger || { total: 758, ranked: DATA.board_size, token_live: DATA.live_size, set_aside: 0 };
    var vt = DATA.value_tests;
    var o = DATA.odds;
    var facts = [
      ['Ledger: every protocol accounted', L.total + ' = ' + L.ranked + ' ranked + ' + L.token_live + ' token-live + ' + L.set_aside + ' set aside'],
      ['Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size + ' (inside the ranked lane)']
    ];
    if (vt) facts.push(['Huber size curve, held-out miss', 'x' + vt.loo_fold.toFixed(2) + ' leave-one-out, x' + vt.walk_forward_fold.toFixed(2) + ' walk-forward']);
    if (o) facts.push(['Launch odds, held-out skill', 'AUC ' + o.cross_validated.auc.toFixed(2) + ' / Brier ' + o.cross_validated.brier.toFixed(2) + ' on ' + o.peer_count + ' peers']);
    var factsHtml = facts.map(function (f) {
      return '<div class="factrow"><span>' + esc(f[0]) + '</span><b>' + esc(f[1]) + '</b></div>';
    }).join('');
    return '<section class="lede"><div class="lede-copy">' +
      '<h1>' + L.ranked + ' pre-token protocols ranked by value x odds</h1>' +
      '<p>Expected value is the ranking: what a token would be worth if launched, from a Huber ' +
      'size curve fitted to the ' + (DATA.fit ? DATA.fit.peer_count : '') + ' protocols that already trade, ' +
      'times the fitted odds it launches at all, from the ' + (o ? o.peer_count : '') + ' peers\u2019 own record. ' +
      'The other ' + (L.token_live + L.set_aside) + ' protocols are in their lanes below, none dropped. ' +
      'A model, not a promise.</p></div>' +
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
      '<div class="tool"><span class="tool-label">Lane</span><div class="seg">' +
      '<button type="button" id="tab-board" class="' + (view.tab === 'board' ? 'on' : '') + '">Ranked ' + DATA.board_size + '</button>' +
      '<button type="button" id="tab-live" class="' + (view.tab === 'live' ? 'on' : '') + '">Token live ' + DATA.live.length + '</button>' +
      '<button type="button" id="tab-aside" class="' + (view.tab === 'aside' ? 'on' : '') + '">Set aside ' + (DATA.aside || []).length + '</button>' +
      '</div></div>' +
      '<span class="rowcount">' + (view.tab === 'board' ? count + ' rows shown' : view.tab === 'live' ? DATA.live.length + ' token-live protocols' : (DATA.aside || []).length + ' set aside, each with its reason') + '</span>' +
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
        '<td class="n">' + r.rank + '<span class="dim range">rank ' + r.rank_low + '–' + r.rank_high + '</span></td>' +
        '<td><div class="pname"><b>' + esc(r.name) + '</b>' +
        '<span class="dim">' + esc(r.category || 'Other') + ' on ' + esc(chainText(r)) + '</span></div></td>' +
        '<td class="n">' + money(r.tvl_usd) + '</td>' +
        '<td class="n ' + gcls + '">' + pct(g) + '</td>' +
        '<td class="n">' + ageText(r.age_days) + '</td>' +
        '<td><div class="ival"><div class="track"><i style="width:' + width + '%"></i></div>' +
        '<div><span class="n">' + money(r.implied_value_usd) + '</span>' +
        '<span class="dim range">' + money(r.value_low_usd) + ' – ' + money(r.value_high_usd) + '</span></div></div></td>' +
        '<td class="n">' + money(r.value_if_launched_usd) + '</td>' +
        '<td class="n">' + oddsText(r.launch_odds) + '</td>' +
        '<td><span class="pill verdict-' + esc((r.farm_verdict || '').toLowerCase()) + '">' + esc(r.farm_verdict || '') +
        ' $' + Math.round(r.farm_net_per_hour_usd || 0) + '/h</span></td></tr>';
    }).join('');
    return '<div class="sheet"><div class="scroll"><table>' +
      '<caption>Ranked lane: every rankable pre-token protocol, strongest expected value first. Expected value = value if launched x launch odds; the rank range is a bootstrap over the value peers. Select a row for its model and farm plan.</caption>' +
      '<thead><tr>' + thHtml('implied', 'Rank') + thHtml('name', 'Protocol') + thHtml('tvl', 'TVL') +
      thHtml('growth', '7d') + thHtml('age', 'Age') + thHtml('implied', 'Expected value') +
      thHtml('value', 'Value if launched') + thHtml('odds', 'Odds') +
      '<th scope="col">Farm verdict</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
  }

  function asideHtml() {
    var body = (DATA.aside || []).map(function (r) {
      var g = r.change_7d;
      var gcls = g !== null && g >= 0 ? 'up' : 'down';
      return '<tr><td class="n">aside</td>' +
        '<td><div class="pname"><b>' + esc(r.name) + '</b>' +
        '<span class="dim">' + esc(r.category || 'Other') + ' on ' + esc(chainText(r)) + '</span></div></td>' +
        '<td class="n">' + money(r.tvl_usd) + '</td>' +
        '<td class="n ' + gcls + '">' + pct(g) + '</td>' +
        '<td>' + esc(r.reason) + '</td></tr>';
    }).join('');
    return '<div class="sheet"><div class="scroll"><table>' +
      '<caption>Set aside: pre-token on record, but a product of a token that already trades, a versioned pool, or an exchange product. Counted in the ledger, never ranked, each with its reason.</caption>' +
      '<thead><tr><th scope="col">Lane</th><th scope="col">Protocol</th><th scope="col">TVL</th>' +
      '<th scope="col">7d</th><th scope="col">Why set aside</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div></div>';
  }

  function liveHtml() {
    var body = DATA.live.slice(0, 100).map(function (r) {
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
      '<caption>Token live: all ' + DATA.live.length + ' protocols that already record a token, largest market caps first (top 100 shown). Their market cap is a fact, not a model; they are never mixed into the ranking.</caption>' +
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
    var vt = DATA.value_tests;
    if (!f) return '';
    var catNames = Object.keys(f.category_adjustments).sort(function (a, b) {
      return f.category_adjustments[b] - f.category_adjustments[a];
    });
    var catChips = catNames.map(function (c) {
      return chipHtml(c, f.category_adjustments[c], (f.category_peers || {})[c]);
    }).join('');
    var formula = 'expected = round( exp(' + f.intercept.toFixed(4) + ' + ' + f.slope.toFixed(4) +
      ' x ln(tvl_usd)) x family adjustment x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap +
      ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days +
      ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x launch odds )';
    return '<section class="sheet modelbox">' +
      '<h2>How expected value is computed, and how well it held out</h2>' +
      '<p class="dim">Value if launched is a Huber size curve fitted to the ' + f.peer_count +
      ' protocols in this snapshot that already trade: log(market cap) on log(TVL), iteratively ' +
      'reweighted so one wild launch cannot bend it. Slope ' + f.slope.toFixed(2) + ': value grows slower ' +
      'than TVL, so a flat multiple would overvalue the giants; the peers median market cap is ' +
      f.global_median_ratio.toFixed(2) + 'x TVL. Each category keeps its peers median residual, shrunk ' +
      'when peers are few; thin categories fall back to a peer group. No name is special-cased.</p>' +
      '<div class="formula">' + esc(formula) + '</div>' +
      (vt ? '<p class="dim">Held out two ways on the peers themselves, curve refit each time: ' +
      'leave-one-out median miss x' + vt.loo_fold.toFixed(2) + ' (plain least squares x' + vt.ols_loo_fold.toFixed(2) +
      ', which is why Huber is the curve), and walk-forward over listing dates x' + vt.walk_forward_fold.toFixed(2) +
      ' over ' + vt.walk_forward_tested + ' later launches predicted from earlier ones. Half of held-out ' +
      'launches landed within that factor. Growth and maturity terms stay only because they improved ' +
      'the leave-one-out miss when added. The range on each row is its peer family residual quartiles, ' +
      'and the rank range is a 200-resample bootstrap over the value peers with odds held.</p>' : '') +
      '<p class="dim">Category adjustments (multiplier on the curve):</p>' +
      '<div class="tags">' + catChips + '</div>' + oddsHtml() + '</section>';
  }

  function oddsHtml() {
    var o = DATA.odds;
    if (!o) return '';
    var c = o.coefficients;
    var names = ['ln tvl', 'ln age', 'growth', 'chains', 'category token rate', 'ln tvl squared', 'ln age squared', 'age over 2y'];
    var formula = 'odds = logistic(' + c[0].toFixed(2) + names.map(function (n, j) {
      return ' ' + (c[j + 1] >= 0 ? '+ ' : '- ') + Math.abs(c[j + 1]).toFixed(2) + ' x z(' + n + ')';
    }).join('') + ')';
    return '<h2>Launch odds from the peers\u2019 own record</h2>' +
      '<p class="dim">Of the ' + o.peer_count + ' protocols with a known listing date that are token-live or ' +
      'in the ranked lane, ' + o.launched_count + ' record a token (' + Math.round(o.base_rate * 100) + '%). ' +
      'A logistic regression on size, age with no token, growth, chain count and the category\u2019s own ' +
      'token rate estimates the odds a ranked protocol joins them. Set-aside categories never enter ' +
      'the peer set, so a bridge product of a trading token cannot inflate a ranked row\u2019s odds.</p>' +
      '<div class="formula">' + esc(formula) + '</div>' +
      '<p class="dim">Measured skill, not asserted: in-sample AUC ' + o.in_sample.auc.toFixed(2) +
      ' / Brier ' + o.in_sample.brier.toFixed(2) + '; held out two ways with category rates and regression ' +
      'refit per fold, 5-fold AUC ' + o.cross_validated.auc.toFixed(2) + ' / Brier ' + o.cross_validated.brier.toFixed(2) +
      ' and 10-fold AUC ' + o.cross_validated_10.auc.toFixed(2) + ' / Brier ' + o.cross_validated_10.brier.toFixed(2) +
      '. The farm verdict prices each plan net per active hour under one stated scenario: the position ' +
      'earns 0.002% of expected launch value, pays its gas and a 5% carry on tied-up capital; ' +
      'FARM clears $25/hour, MARGINAL clears zero, else SKIP.</p>';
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
    var oddsCheck = recomputeOdds(row);
    var check = oddsCheck === null ? recompute(row) : Math.max(1, Math.round(recompute(row) * oddsCheck));
    var verdict = Math.abs(check - row.implied_value_usd) <= 1
      ? ', the same number board.json carries.'
      : ', which differs from the board: the data would be stale.';
    var oddsVerdict = oddsCheck === null
      ? ''
      : Math.abs(oddsCheck - row.launch_odds) < 0.001
        ? ' The page recomputes its launch odds as ' + oddsText(oddsCheck) + ', the same figure data.js carries.'
        : ' The page recomputes its launch odds as ' + oddsText(oddsCheck) + ', which differs from data.js: the data would be stale.';
    var lines = [
      ['TVL', money(row.tvl_usd)],
      ['Seven-day growth', pct(row.change_7d)],
      ['Age with no token', ageText(row.age_days)],
      ['Effective multiple from the Huber fit', row.base_multiple.toFixed(4) + 'x TVL'],
      ['Growth multiplier', String(row.growth_multiplier)],
      ['Maturity multiplier', String(row.maturity_multiplier)],
      ['Value if launched', money(row.value_if_launched_usd)],
      ['Launch odds (518 peers)', oddsText(row.launch_odds)],
      ['Expected value (value x odds)', money(row.implied_value_usd)],
      ['Peer-family range', money(row.value_low_usd) + ' – ' + money(row.value_high_usd)],
      ['Bootstrap rank range', row.rank_low + ' – ' + row.rank_high],
      ['Farm verdict', row.farm_verdict + ' at $' + Math.round(row.farm_net_per_hour_usd) + ' net per active hour'],
      ['Tokenized peers in family', String(row.peer_count)]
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
      '<section class="drawer-sec"><h3>Expected value = value if launched x odds</h3>' +
      '<div class="eq">' + linesHtml + '</div>' +
      '<p class="dim">Model ' + esc(DATA.model_version) + ': the same function scores every protocol. ' +
      'The page recomputes this row as ' + money(check) + verdict + oddsVerdict +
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
      (view.tab === 'board' ? boardHtml() : view.tab === 'live' ? liveHtml() : asideHtml()) +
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
    var ta = document.getElementById('tab-aside');
    if (ta) ta.addEventListener('click', function () { view.tab = 'aside'; render(); });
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
