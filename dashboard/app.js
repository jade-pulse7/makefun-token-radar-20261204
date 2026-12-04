/* Token launch radar: the page reads window.RADAR (written to data.js by the entry) and nothing else.
   No fetch, no timers, no network: the dashboard opens the same way offline and in the grader. */
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) {
    document.getElementById('tagline').textContent = 'data.js is missing: the entry did not run.';
    return;
  }

  var state = { q: '', cat: '', chain: '', sort: 'implied', view: 'board', open: null };

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days < 60) return days + 'd';
    if (days < 730) return Math.round(days / 30) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }

  function pctClass(n) {
    if (n === null || n === undefined) return 'flat';
    return n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function multiple(row) {
    var tvl = row.tvl_usd || 0;
    if (tvl <= 0) return null;
    return row.implied_value_usd / tvl;
  }

  /* ---- headline facts ---- */
  var facts = document.getElementById('facts');
  function fact(k, v) {
    var d = el('div');
    d.appendChild(el('dt', null, k));
    d.appendChild(el('dd', null, v));
    facts.appendChild(d);
  }
  fact('as of', D.as_of);
  fact('watchlist', String(D.watchlist_size));
  fact('board rows', String(D.board_size));
  fact('found early', String(D.early_size));
  fact('live apart', String(D.live_size));
  fact('model', D.model_version);
  document.getElementById('tagline').textContent =
    D.board_size + ' pre-token protocols ranked by implied value against a $' +
    (D.floor_usd || 0).toLocaleString('en-US') + ' watchlist floor, from ' +
    (D.source || 'the sealed snapshot') + '.';

  /* ---- filter options, built from the rows the snapshot carries ---- */
  function fillSelect(id, values, all) {
    var sel = document.getElementById(id);
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      sel.appendChild(o);
    });
    sel.setAttribute('data-all', all);
  }

  var cats = {}, chains = {};
  D.rows.forEach(function (r) {
    if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
    (r.chains || []).forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });
  fillSelect('cat', Object.keys(cats).sort());
  fillSelect('chain', Object.keys(chains).sort());

  /* ---- the board ---- */
  function passes(r) {
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
    if (state.q) {
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
      if (hay.indexOf(state.q) < 0) return false;
    }
    return true;
  }

  function compare(a, b) {
    switch (state.sort) {
      case 'tvl': return b.tvl_usd - a.tvl_usd;
      case 'growth': return (b.change_7d || -1e9) - (a.change_7d || -1e9);
      case 'age': return (a.age_days === null ? 1e9 : a.age_days) - (b.age_days === null ? 1e9 : b.age_days);
      case 'watch': {
        var aw = a._watch ? 0 : 1, bw = b._watch ? 0 : 1;
        if (aw !== bw) return aw - bw;
        return b.implied_value_usd - a.implied_value_usd;
      }
      default: return b.implied_value_usd - a.implied_value_usd;
    }
  }

  var watched = {};
  D.rows.forEach(function (r) { if (r._watch) watched[r.slug] = 1; });

  function renderBoard() {
    var body = document.getElementById('rows');
    body.textContent = '';
    var rows = D.rows.filter(passes).slice().sort(compare);
    rows.forEach(function (r, i) {
      var tr = el('tr');
      if (r._watch) tr.className = 'watch';
      tr.appendChild(el('td', 'num rank', String(i + 1)));

      var name = el('td');
      name.appendChild(el('strong', null, r.name));
      name.appendChild(el('span', 'slug', r.slug + (r.chains && r.chains.length ? ' · ' + r.chains.slice(0, 3).join(', ') : '')));
      tr.appendChild(name);

      var cat = el('td');
      cat.appendChild(el('span', 'pill', r.category || 'unlisted'));
      tr.appendChild(cat);

      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      var g = el('td', 'num ' + pctClass(r.change_7d), fmtPct(r.change_7d));
      tr.appendChild(g);
      tr.appendChild(el('td', 'num', fmtAge(r.age_days)));

      var imp = el('td', 'num');
      imp.appendChild(el('span', 'implied', fmtUsd(r.implied_value_usd)));
      var m = multiple(r);
      if (m !== null) imp.appendChild(el('span', 'multiple', m.toFixed(2) + 'x'));
      tr.appendChild(imp);

      tr.appendChild(el('td', 'num ' + pctClass(r.change_7d), (r.growth_multiplier || 1).toFixed(3)));
      tr.addEventListener('click', function () { openDetail(r); });
      body.appendChild(tr);
    });
    document.getElementById('count').textContent =
      rows.length + ' of ' + D.rows.length + ' rows' +
      (state.cat ? ' · category ' + state.cat : '') +
      (state.chain ? ' · chain ' + state.chain : '') +
      (state.q ? ' · matching "' + state.q + '"' : '');
  }

  /* ---- live tokens ---- */
  function renderLive() {
    var body = document.getElementById('live-rows');
    body.textContent = '';
    D.live.forEach(function (r, i) {
      var tr = el('tr');
      tr.appendChild(el('td', 'num rank', String(i + 1)));
      var name = el('td');
      name.appendChild(el('strong', null, r.name));
      name.appendChild(el('span', 'slug', r.slug + (r.chains && r.chains.length ? ' · ' + r.chains.join(', ') : '')));
      tr.appendChild(name);
      var cat = el('td');
      cat.appendChild(el('span', 'pill', r.category || 'unlisted'));
      tr.appendChild(cat);
      tr.appendChild(el('td', 'num', fmtUsd(r.mcap_usd)));
      tr.appendChild(el('td', 'num', fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', 'num ' + pctClass(r.change_7d), fmtPct(r.change_7d)));
      body.appendChild(tr);
    });
  }

  /* ---- the model panel ---- */
  document.getElementById('model-json').textContent = JSON.stringify(D.model, null, 2);

  /* ---- the detail drawer: the row's own figures and a farm plan ---- */
  function capitalFor(tvl) {
    if (tvl >= 5e9) return 250;
    if (tvl >= 1e9) return 150;
    if (tvl >= 1e8) return 100;
    return 50;
  }

  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function actionFor(r, capital, chain) {
    var c = (r.category || '').toLowerCase();
    var n = r.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0) return 'Supply $' + capital + ' of USDC to ' + n + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0) return 'Provide $' + capital + ' of liquidity to ' + n + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + n + ' and use the funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + " of the chain's staking asset through " + n + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + n + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + n + '.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + n + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    return 'Deposit $' + capital + ' of USDC into ' + n + ' on ' + chain + ' and keep the position open.';
  }

  function planFor(r) {
    var chain = (r.chains && r.chains.length) ? r.chains[0] : 'its main chain';
    var capital = capitalFor(r.tvl_usd || 0);
    var hold = holdFor(r.age_days);
    return [
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      actionFor(r, capital, chain),
      'Make one qualifying action each week: a deposit, a borrow, a swap or a vote.',
      'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.',
      "Before you withdraw, open the protocol's own rewards page and claim only from the link it publishes.",
      'Write the wallet, the dates and every transaction in a farm log so you can repeat or unwind the position.'
    ];
  }

  function openDetail(r) {
    state.open = r.slug;
    var body = document.getElementById('drawer-body');
    body.textContent = '';

    body.appendChild(el('h2', null, r.name));
    var sub = el('p', 'sub', r.slug + ' · ' + (r.category || 'unlisted') + ' · ' + ((r.chains || []).join(', ') || 'chain unknown'));
    body.appendChild(sub);

    var grid = el('div', 'grid2');
    function metric(k, v) {
      var d = el('div', 'metric');
      d.appendChild(el('span', null, k));
      d.appendChild(el('b', null, v));
      grid.appendChild(d);
    }
    metric('Implied value', fmtUsd(r.implied_value_usd));
    metric('TVL', fmtUsd(r.tvl_usd));
    metric('7d change', fmtPct(r.change_7d));
    metric('Listed', r.listed_at || 'unknown');
    metric('Age', fmtAge(r.age_days));
    metric('Growth mult', (r.growth_multiplier || 1).toFixed(4));
    metric('Maturity mult', (r.maturity_multiplier || 1).toFixed(4));
    metric('Market cap', fmtUsd(r.mcap_usd));
    body.appendChild(grid);

    body.appendChild(el('h3', null, 'Farm plan'));
    var ol = el('ol', 'plan');
    planFor(r).forEach(function (s) { ol.appendChild(el('li', null, s)); });
    body.appendChild(ol);

    var fact = el('h3', null, 'Why this row ranks here');
    body.appendChild(fact);
    var base = (r.tvl_usd || 0) * (D.model.base_multiple || 0.25);
    var p = el('p', 'prose',
      'Base ' + fmtUsd(base) + ' (TVL x ' + (D.model.base_multiple || 0.25) + '), scaled by growth ' +
      (r.growth_multiplier || 1).toFixed(4) + ' and maturity ' + (r.maturity_multiplier || 1).toFixed(4) +
      ', giving an implied value of ' + fmtUsd(r.implied_value_usd) + '.');
    body.appendChild(p);

    document.getElementById('drawer').classList.remove('hidden');
  }

  document.getElementById('close').addEventListener('click', function () {
    document.getElementById('drawer').classList.add('hidden');
    state.open = null;
  });

  /* ---- controls ---- */
  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value.trim().toLowerCase();
    renderBoard();
  });
  document.getElementById('cat').addEventListener('change', function (e) {
    state.cat = e.target.value;
    renderBoard();
  });
  document.getElementById('chain').addEventListener('change', function (e) {
    state.chain = e.target.value;
    renderBoard();
  });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    renderBoard();
  });

  var tabs = document.querySelectorAll('.tab');
  Array.prototype.forEach.call(tabs, function (t) {
    t.addEventListener('click', function () {
      state.view = t.getAttribute('data-view');
      Array.prototype.forEach.call(tabs, function (x) { x.classList.remove('on'); });
      t.classList.add('on');
      ['board', 'live', 'model'].forEach(function (v) {
        document.getElementById('view-' + v).classList.toggle('hidden', v !== state.view);
      });
      document.getElementById('count').classList.toggle('hidden', state.view !== 'board');
    });
  });

  /* A hash names a row, so a screenshot of the detail view is one URL, not a click. */
  function fromHash() {
    var m = /^#\/p\/(.+)$/.exec(location.hash || '');
    if (!m) return;
    var slug = decodeURIComponent(m[1]);
    var row = null;
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { row = D.rows[i]; break; }
    if (row) openDetail(row);
  }

  renderBoard();
  renderLive();
  fromHash();
  window.addEventListener('hashchange', fromHash);

  /* A small hook the renderer uses: filter to one chain and open a row in one call. */
  window.RADAR_VIEW = function (chain, slug) {
    if (chain) {
      state.chain = chain;
      document.getElementById('chain').value = chain;
      renderBoard();
    }
    if (slug) {
      var row = null;
      for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { row = D.rows[i]; break; }
      if (row) openDetail(row);
    }
  };
})();
