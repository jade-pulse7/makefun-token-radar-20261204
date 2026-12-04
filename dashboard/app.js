/* The board reads window.RADAR, written by main.ts into data.js, and nothing else:
   no fetch, no timers, no network. It renders the same offline and in the grader. */
(function () {
  'use strict';

  var D = window.RADAR;
  var sub = document.getElementById('sub');
  if (!D) {
    sub.textContent = 'data.js is missing: the entry did not run.';
    return;
  }

  var state = { q: '', cat: '', chain: '', sort: 'implied' };

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days < 60) return days + 'd';
    if (days < 730) return Math.round(days / 30) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }

  function tone(n) {
    if (n === null || n === undefined) return '';
    return n > 0.05 ? 'up' : n < -0.05 ? 'down' : '';
  }

  function cell(tr, text, cls) {
    var td = document.createElement('td');
    td.textContent = text;
    if (cls) td.className = cls;
    tr.appendChild(td);
  }

  sub.textContent =
    D.board_size + ' pre-token protocols ranked by implied value against a $' +
    (D.floor_usd || 0).toLocaleString('en-US') + ' watchlist floor, from ' +
    (D.source || 'the sealed snapshot') + ' as of ' + D.as_of +
    ' (model ' + D.model_version + ', ' + D.watchlist_size + ' on the watchlist, ' +
    D.live_size + ' live tokens kept apart).';

  var cats = [], chains = [];
  D.rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    (r.chains || []).forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort();
  chains.sort();
  cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    document.getElementById('cat').appendChild(o);
  });
  chains.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    document.getElementById('chain').appendChild(o);
  });

  function passes(r) {
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
    if (state.q) {
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
      if (hay.indexOf(state.q) < 0) return false;
    }
    return true;
  }

  function order(a, b) {
    if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd;
    if (state.sort === 'growth') return (b.change_7d || -1e9) - (a.change_7d || -1e9);
    if (state.sort === 'age') {
      return (a.age_days === null ? 1e9 : a.age_days) - (b.age_days === null ? 1e9 : b.age_days);
    }
    return b.implied_value_usd - a.implied_value_usd;
  }

  function render() {
    var body = document.getElementById('rows');
    body.textContent = '';
    var rows = D.rows.filter(passes).slice().sort(order);
    rows.forEach(function (r, i) {
      var tr = document.createElement('tr');
      tr.className = 'row';
      cell(tr, String(i + 1), 'num rank');
      var name = document.createElement('td');
      var strong = document.createElement('b');
      strong.textContent = r.name;
      name.appendChild(strong);
      var slug = document.createElement('span');
      slug.className = 'slug';
      slug.textContent = r.slug + ((r.chains || []).length ? ' · ' + r.chains.slice(0, 3).join(', ') : '');
      name.appendChild(slug);
      tr.appendChild(name);
      cell(tr, r.category || 'unlisted');
      cell(tr, usd(r.tvl_usd), 'num');
      cell(tr, pct(r.change_7d), 'num ' + tone(r.change_7d));
      cell(tr, age(r.age_days), 'num');
      cell(tr, usd(r.implied_value_usd), 'num implied');
      tr.addEventListener('click', function () { detail(r); });
      body.appendChild(tr);
    });
    document.getElementById('count').textContent =
      rows.length + ' of ' + D.rows.length + ' rows' +
      (state.cat ? ' · ' + state.cat : '') +
      (state.chain ? ' · ' + state.chain : '') +
      (state.q ? ' · "' + state.q + '"' : '');
  }

  function plan(r) {
    var chain = (r.chains && r.chains.length) ? r.chains[0] : 'its main chain';
    var cap = r.tvl_usd >= 1e9 ? 150 : r.tvl_usd >= 1e8 ? 100 : 50;
    return [
      'Use a wallet that holds only the funds you plan to farm and keep its recovery phrase offline.',
      'Put about $' + cap + ' to work on ' + chain + ' through ' + r.name + ': a deposit, a borrow or a swap.',
      'Repeat one qualifying action every week so more than one snapshot counts the activity.',
      'Hold the position for at least 30 days before you claim anything.',
      'Claim only from the rewards page ' + r.name + ' publishes, never from a link you were sent.',
      'Write the wallet, the dates and every transaction in a farm log so you can close or repeat it.'
    ];
  }

  function detail(r) {
    var body = document.getElementById('panel-body');
    body.textContent = '';
    function add(tag, text, cls) {
      var e = document.createElement(tag);
      e.textContent = text;
      if (cls) e.className = cls;
      body.appendChild(e);
      return e;
    }
    add('h2', r.name);
    add('p', r.slug + ' · ' + (r.category || 'unlisted') + ' · ' + ((r.chains || []).join(', ') || 'chain unknown'), 'slug');
    var grid = add('div', '', 'grid');
    [
      ['Implied value', usd(r.implied_value_usd)],
      ['TVL', usd(r.tvl_usd)],
      ['7d change', pct(r.change_7d)],
      ['Listed', r.listed_at || 'unknown'],
      ['Age', age(r.age_days)],
      ['Growth mult', (r.growth_multiplier || 1).toFixed(4)],
      ['Maturity mult', (r.maturity_multiplier || 1).toFixed(4)],
      ['Market cap', usd(r.mcap_usd)]
    ].forEach(function (pair) {
      var box = document.createElement('div');
      box.className = 'metric';
      var k = document.createElement('span');
      k.textContent = pair[0];
      var v = document.createElement('b');
      v.textContent = pair[1];
      box.appendChild(k);
      box.appendChild(v);
      grid.appendChild(box);
    });
    add('h3', 'Farm plan');
    var ol = document.createElement('ol');
    ol.className = 'plan';
    plan(r).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      ol.appendChild(li);
    });
    body.appendChild(ol);
    add('p',
      'Base ' + usd((r.tvl_usd || 0) * (D.model.base_multiple || 0.25)) +
      ' (TVL x ' + (D.model.base_multiple || 0.25) + '), scaled by growth ' +
      (r.growth_multiplier || 1).toFixed(4) + ' and maturity ' +
      (r.maturity_multiplier || 1).toFixed(4) + '.', 'prose');
    document.getElementById('panel').hidden = false;
  }

  document.getElementById('close').addEventListener('click', function () {
    document.getElementById('panel').hidden = true;
  });
  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value.trim().toLowerCase();
    render();
  });
  document.getElementById('cat').addEventListener('change', function (e) {
    state.cat = e.target.value;
    render();
  });
  document.getElementById('chain').addEventListener('change', function (e) {
    state.chain = e.target.value;
    render();
  });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    render();
  });

  /* A hash names one row, so the detail view is a URL and not a click. */
  function fromHash() {
    var m = /^#\/p\/(.+)$/.exec(location.hash || '');
    if (!m) return;
    var slug = decodeURIComponent(m[1]);
    for (var i = 0; i < D.rows.length; i++) {
      if (D.rows[i].slug === slug) {
        detail(D.rows[i]);
        return;
      }
    }
  }

  render();
  fromHash();
  window.addEventListener('hashchange', fromHash);
})();
