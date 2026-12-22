/* نوت مبيعات — app.js
   حسابات بسيطة: منتج بسعر شراء وكمية، بيع بسعر بيع، ربح، ومصاريف شحن.
   البيانات محفوظة على الجهاز دايمًا، وبتتزامن مع Firebase لما يكون فيه حساب. */
(function () {
  'use strict';

  var LS_KEY = 'salesnote-v1';
  var state = { products: [], sales: [], expenses: [], supplies: [] };
  var ui = { tab: 'home', pick: '', saleProductId: null, saleQty: 1, salePrice: '', range: 'today', supplyId: null };

  /* ---------------- helpers ---------------- */
  function now() { return Date.now(); }
  function rid() { return 'r' + now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(String(v == null ? '' : v).replace(/,/g, '').replace(/[^\d.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function fmt(n) {
    var v = Math.round(num(n) * 100) / 100;
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(v);
  }
  function egp(n) { return fmt(n) + ' ج.م'; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function dayLabel(ts) {
    try { return new Date(ts).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' }); }
    catch (e) { return ''; }
  }

  /* ---------------- storage ---------------- */
  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      var d = JSON.parse(raw) || {};
      state.products = d.products || [];
      state.sales = d.sales || [];
      state.expenses = d.expenses || [];
      state.supplies = d.supplies || [];
    } catch (e) { }
  }
  function saveLocal() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
  }
  function find(coll, id) {
    var arr = state[coll];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function put(coll, rec) {
    var arr = state[coll], i = -1;
    for (var k = 0; k < arr.length; k++) if (arr[k].id === rec.id) { i = k; break; }
    if (i >= 0) arr[i] = rec; else arr.push(rec);
    saveLocal();
  }
  function pushCloud(coll, rec) {
    try { if (window.Sync && window.Sync.push) window.Sync.push(coll, rec); } catch (e) { }
  }

  /* ---------------- التكلفة والتوريد ---------------- */
  function costOf(p) {
    return p && p.avgCost != null ? num(p.avgCost) : num(p && p.buyPrice);
  }
  function round4(n) { return Math.round(n * 10000) / 10000; }

  /* كل توريد بيتسجل لوحده بسعره وكميته */
  function addSupplyRecord(product, qty, unitPrice) {
    var rec = {
      id: rid(), productId: product.id, name: product.name,
      qty: qty, unitPrice: num(unitPrice),
      ts: now(), updatedAt: now(), deleted: false
    };
    put('supplies', rec); pushCloud('supplies', rec);
    return rec;
  }

  /* المنتجات القديمة اللي اتضافت قبل التوريد: بنعملها توريد افتتاحي بسعرها وكميتها */
  function migrate() {
    var changed = false;
    live(state.products).forEach(function (p) {
      var legacy = p.avgCost == null;   // منتج من قبل التوريد، لسه معندوش متوسط تكلفة
      if (legacy) { p.avgCost = num(p.buyPrice); p.updatedAt = now(); changed = true; }
      /* التوريد الافتتاحي بيتعمل مرة واحدة بس للمنتجات القديمة، عند الجهاز اللي المنتج اتسجل عليه.
         أي منتج جاي من السحابة أو متسجل بعد التوريد عنده متوسط تكلفة، فمش بنخترع له توريد وهمي هنا. */
      if (!legacy) return;
      var hasSupply = false;
      for (var i = 0; i < state.supplies.length; i++) {
        if (state.supplies[i].productId === p.id && !state.supplies[i].deleted) { hasSupply = true; break; }
      }
      if (!hasSupply && num(p.qty) > 0) {
        var rec = {
          id: 'open-' + p.id, productId: p.id, name: p.name,
          qty: num(p.qty), unitPrice: num(p.buyPrice),
          ts: num(p.ts) || now(), updatedAt: now(), deleted: false
        };
        put('supplies', rec); pushCloud('supplies', rec);
        changed = true;
      }
    });
    if (changed) saveLocal();
  }

  /* ---------------- mutations ---------------- */
  function addProduct(name, buyPrice, qty) {
    name = String(name == null ? '' : name).trim();
    if (!name) return { ok: false, error: 'اكتب اسم المنتج' };
    var price = num(buyPrice);
    var q = Math.max(0, Math.floor(num(qty)));
    var p = {
      id: rid(), name: name, buyPrice: price, avgCost: price, qty: q,
      lastSell: null, ts: now(), updatedAt: now(), deleted: false
    };
    put('products', p); pushCloud('products', p);
    if (q > 0) addSupplyRecord(p, q, price);
    return { ok: true, product: p };
  }

  function updateProduct(id, patch) {
    var p = find('products', id);
    if (!p) return { ok: false, error: 'المنتج مش موجود' };
    var p2 = Object.assign({}, p, { updatedAt: now() });
    if (patch.name != null && String(patch.name).trim()) p2.name = String(patch.name).trim();
    if (patch.qty != null) {
      var target = Math.max(0, Math.floor(num(patch.qty)));
      var delta = target - num(p.qty);
      if (delta !== 0) {
        addSupplyRecord(p, delta, costOf(p));   // تسوية بنفس المتوسط، فالمتوسط مبيتغيرش
        p2.qty = target;
      }
    }
    put('products', p2); pushCloud('products', p2);
    return { ok: true, product: p2 };
  }

  function supplyProduct(id, qty, unitPrice) {
    var p = find('products', id);
    if (!p || p.deleted) return { ok: false, error: 'المنتج مش موجود' };
    qty = Math.floor(num(qty));
    if (!(qty > 0)) return { ok: false, error: 'اكتب كمية التوريد' };
    var price = num(unitPrice);
    if (!(price > 0)) return { ok: false, error: 'اكتب سعر الشراء' };
    var oldQty = Math.max(0, num(p.qty));
    var oldAvg = costOf(p);
    var newQty = oldQty + qty;
    var newAvg = newQty > 0 ? ((oldQty * oldAvg) + (qty * price)) / newQty : price;
    var rec = addSupplyRecord(p, qty, price);
    var p2 = Object.assign({}, p, { qty: newQty, avgCost: round4(newAvg), updatedAt: now() });
    put('products', p2); pushCloud('products', p2);
    return { ok: true, product: p2, supply: rec };
  }

  function deleteProduct(id) {
    var p = find('products', id);
    if (!p) return { ok: false };
    var p2 = Object.assign({}, p, { deleted: true, updatedAt: now() });
    put('products', p2); pushCloud('products', p2);
    return { ok: true };
  }

  function recordSale(productId, qty, sellPrice) {
    var p = find('products', productId);
    if (!p || p.deleted) return { ok: false, error: 'المنتج مش موجود' };
    qty = Math.floor(num(qty));
    if (!(qty > 0)) return { ok: false, error: 'الكمية لازم تكون 1 أو أكتر' };
    if (qty > p.qty) return { ok: false, error: 'المتاح ' + p.qty + ' بس' };
    var sp = num(sellPrice);
    if (!(sp > 0)) return { ok: false, error: 'اكتب سعر البيع' };
    var bp = costOf(p);
    var sale = {
      id: rid(), productId: p.id, name: p.name, qty: qty,
      buyPrice: bp, sellPrice: sp, profit: (sp - bp) * qty,
      ts: now(), updatedAt: now(), deleted: false
    };
    put('sales', sale); pushCloud('sales', sale);
    var p2 = Object.assign({}, p, { qty: p.qty - qty, lastSell: sp, updatedAt: now() });
    put('products', p2); pushCloud('products', p2);
    return { ok: true, sale: sale };
  }

  function deleteSale(id) {
    var s = find('sales', id);
    if (!s || s.deleted) return { ok: false };
    var s2 = Object.assign({}, s, { deleted: true, updatedAt: now() });
    put('sales', s2); pushCloud('sales', s2);
    var p = find('products', s.productId);
    if (p && !p.deleted) {
      var p2 = Object.assign({}, p, { qty: p.qty + s.qty, updatedAt: now() });
      put('products', p2); pushCloud('products', p2);
    }
    return { ok: true };
  }

  function addExpense(amount, note) {
    var amt = num(amount);
    if (!(amt > 0)) return { ok: false, error: 'اكتب مبلغ الشحن' };
    var e = { id: rid(), amount: amt, note: String(note == null ? '' : note).trim(), ts: now(), updatedAt: now(), deleted: false };
    put('expenses', e); pushCloud('expenses', e);
    return { ok: true, expense: e };
  }

  function deleteExpense(id) {
    var e = find('expenses', id);
    if (!e || e.deleted) return { ok: false };
    var e2 = Object.assign({}, e, { deleted: true, updatedAt: now() });
    put('expenses', e2); pushCloud('expenses', e2);
    return { ok: true };
  }

  /* ---------------- totals ---------------- */
  function live(arr) { return arr.filter(function (r) { return !r.deleted; }); }
  function totals() {
    var gross = 0, ship = 0;
    live(state.sales).forEach(function (s) { gross += num(s.profit); });
    live(state.expenses).forEach(function (e) { ship += num(e.amount); });
    return { gross: gross, shipping: ship, net: gross - ship };
  }

  /* ---------------- remote merge (called by sync.js) ---------------- */
  function applyRemote(coll, docs, opts) {
    if (!state[coll]) return;
    var arr = state[coll];
    var byId = {};
    for (var i = 0; i < arr.length; i++) byId[arr[i].id] = arr[i];
    var seen = {};
    var changed = false;
    (docs || []).forEach(function (rd) {
      if (!rd || !rd.id) return;
      seen[rd.id] = true;
      var loc = byId[rd.id];
      if (!loc) { arr.push(rd); changed = true; return; }
      var ru = num(rd.updatedAt), lu = num(loc.updatedAt);
      if (ru > lu) { arr[arr.indexOf(loc)] = rd; changed = true; }
      else if (lu > ru) { pushCloud(coll, loc); }
    });
    if (opts && opts.first) {
      arr.forEach(function (loc) { if (!seen[loc.id]) pushCloud(coll, loc); });
    }
    if (changed) { saveLocal(); render(); }
  }

  /* ---------------- render: home ---------------- */
  function homeHTML() {
    var t = totals();
    var recent = live(state.sales).slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 6);
    var h = '';
    h += '<section class="profit-card' + (t.net < 0 ? ' neg' : '') + '">';
    h += '<div class="pc-label">صافي الربح</div>';
    h += '<div class="pc-value" id="netProfit">' + fmt(t.net) + '<span class="cur">ج.م</span></div>';
    h += '<div class="pc-split">';
    h += '<div><span>أرباح المبيعات</span><b>' + fmt(t.gross) + '</b></div>';
    h += '<div><span>مصاريف الشحن</span><b>' + fmt(t.shipping) + '</b></div>';
    h += '</div></section>';
    h += '<button class="cta" data-act="new-sale">بيع جديد</button>';
    h += '<div class="section-head"><span>آخر المبيعات</span></div>';
    if (!recent.length) {
      h += '<div class="empty">مفيش مبيعات لسه.<br>ابدأ بإضافة منتج من تبويب المنتجات.</div>';
    } else {
      h += '<div class="list">';
      recent.forEach(function (s) {
        h += '<div class="row">' +
          '<div class="row-main"><b>' + esc(s.name) + '</b>' +
          '<span class="muted">' + s.qty + ' × ' + fmt(s.sellPrice) + ' ج.م · ' + dayLabel(s.ts) + '</span></div>' +
          '<div class="row-side"><b class="' + (s.profit < 0 ? 'neg' : 'pos') + '">' + fmt(s.profit) + '</b>' +
          '<button class="icon-btn" data-act="del-sale" data-id="' + s.id + '" aria-label="حذف البيع">×</button></div>' +
          '</div>';
      });
      h += '</div>';
    }
    return h;
  }

  /* ---------------- render: products ---------------- */
  function productsHTML() {
    var ps = live(state.products).slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
    var h = '<div class="section-head"><span>المنتجات</span>' +
      '<button class="btn-soft" data-act="new-product">+ منتج</button></div>';
    if (!ps.length) {
      return h + '<div class="empty">لسه مفيش منتجات.<br>اضغط «+ منتج» واكتب الاسم وسعر الشراء والكمية.</div>';
    }
    h += '<div class="list">';
    ps.forEach(function (p) {
      h += '<button class="row tap" data-act="row-product" data-id="' + p.id + '">' +
        '<div class="row-main"><b>' + esc(p.name) + '</b>' +
        '<span class="muted">متوسط التكلفة ' + fmt(costOf(p)) + ' ج.م</span></div>' +
        '<div class="row-side"><div class="qty-box' + (p.qty <= 0 ? ' low' : '') + '">' +
        '<b>' + p.qty + '</b><span>متاح</span></div></div>' +
        '</button>';
    });
    h += '</div>';
    return h;
  }

  /* ---------------- render: sale ---------------- */
  function pickListHTML() {
    var q = String(ui.pick || '').trim();
    var ps = live(state.products).filter(function (p) {
      return !q || p.name.indexOf(q) !== -1;
    }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
    if (!ps.length) {
      return '<div class="empty">' + (live(state.products).length ? 'مفيش منتج بالاسم ده' : 'لسه مفيش منتجات.<br>ضيف منتج الأول من تبويب المنتجات.') + '</div>';
    }
    var h = '<div class="list">';
    ps.forEach(function (p) {
      var price = p.lastSell != null ? p.lastSell : p.buyPrice;
      h += '<button class="pick-row' + (p.qty <= 0 ? ' out' : '') + '" data-act="pick-product" data-id="' + p.id + '">' +
        '<div class="row-main"><b>' + esc(p.name) + '</b>' +
        '<span class="muted">آخر سعر بيع ' + fmt(price) + ' ج.م</span></div>' +
        '<span class="qty">' + (p.qty > 0 ? 'متاح ' + p.qty : 'خلص') + '</span></button>';
    });
    return h + '</div>';
  }

  function saleHTML() {
    if (ui.saleProductId) {
      var p = find('products', ui.saleProductId);
      if (!p || p.deleted) { ui.saleProductId = null; ui.salePrice = ''; return saleHTML(); }
      var price = ui.salePrice === '' ? (p.lastSell != null ? p.lastSell : p.buyPrice) : ui.salePrice;
      return '<div class="panel">' +
        '<div class="sale-head"><div><b>' + esc(p.name) + '</b>' +
        '<span class="muted">متوسط التكلفة ' + fmt(costOf(p)) + ' ج.م · المتاح ' + p.qty + '</span></div>' +
        '<button class="btn-soft" data-act="back-picker">تغيير</button></div>' +
        '<div class="field"><label>الكمية</label>' +
        '<div class="stepper">' +
        '<button data-act="qty-inc" aria-label="زيادة">+</button>' +
        '<input class="input num" id="saleQty" inputmode="numeric" value="' + ui.saleQty + '" readonly>' +
        '<button data-act="qty-dec" aria-label="نقص">−</button>' +
        '</div></div>' +
        '<div class="field"><label>سعر البيع للواحدة</label>' +
        '<input class="input num" id="salePrice" inputmode="decimal" value="' + esc(price) + '"></div>' +
        '<button class="cta" data-act="save-sale">تسجيل البيع</button>' +
        '</div>';
    }
    return '<div class="search">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
      '<input class="input" id="pickInput" placeholder="دوّر على منتج" value="' + esc(ui.pick) + '" autocomplete="off"></div>' +
      '<div id="pickList">' + pickListHTML() + '</div>';
  }

  /* ---------------- render: expenses ---------------- */
  function expensesHTML() {
    var es = live(state.expenses).slice().sort(function (a, b) { return b.ts - a.ts; });
    var t = totals();
    var h = '<section class="profit-card small"><div class="pc-label">إجمالي مصاريف الشحن</div>' +
      '<div class="pc-value danger-value">' + fmt(t.shipping) + '<span class="cur">ج.م</span></div></section>' +
      '<button class="cta" data-act="new-expense">+ مصاريف شحن</button>' +
      '<div class="section-head"><span>المصاريف</span></div>';
    if (!es.length) return h + '<div class="empty">مفيش مصاريف شحن مسجلة.</div>';
    h += '<div class="list">';
    es.forEach(function (e) {
      h += '<div class="row">' +
        '<div class="row-main"><b>' + (e.note ? esc(e.note) : 'شحن') + '</b>' +
        '<span class="muted">' + dayLabel(e.ts) + '</span></div>' +
        '<div class="row-side"><b class="neg">' + fmt(e.amount) + '</b>' +
        '<button class="icon-btn" data-act="del-expense" data-id="' + e.id + '" aria-label="حذف">×</button></div>' +
        '</div>';
    });
    return h + '</div>';
  }

  /* ---------------- render: report ---------------- */
  var RANGES = [
    { id: 'today', label: 'النهاردة' },
    { id: 'week', label: '7 أيام' },
    { id: 'month', label: 'الشهر' },
    { id: 'all', label: 'الكل' }
  ];

  function rangeStart(range) {
    var d = new Date();
    if (range === 'all') return 0;
    if (range === 'week') { d.setHours(0, 0, 0, 0); return d.getTime() - 6 * 86400000; }
    if (range === 'month') { return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function reportData(range) {
    var from = rangeStart(range);
    var sales = live(state.sales).filter(function (s) { return num(s.ts) >= from; });
    var expenses = live(state.expenses).filter(function (e) { return num(e.ts) >= from; });
    var gross = 0, ship = 0;
    sales.forEach(function (s) { gross += num(s.profit); });
    expenses.forEach(function (e) { ship += num(e.amount); });
    var map = {};
    sales.forEach(function (s) {
      var key = s.productId || ('n:' + s.name);
      var rec = map[key];
      if (!rec) rec = map[key] = { name: s.name, qty: 0, profit: 0, lastTs: -1, productId: s.productId || null };
      rec.qty += num(s.qty);
      rec.profit += num(s.profit);
      if (num(s.ts) >= rec.lastTs) { rec.lastTs = num(s.ts); rec.name = s.name; }
    });
    Object.keys(map).forEach(function (k) {
      var pid = map[k].productId;
      var p = pid ? find('products', pid) : null;
      if (p && !p.deleted) map[k].name = p.name;
    });
    var rows = Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.profit - a.profit; });
    return { gross: gross, shipping: ship, net: gross - ship, rows: rows, count: sales.length };
  }

  function reportHTML() {
    var range = ui.range || 'today';
    var label = 'الكل';
    RANGES.forEach(function (r) { if (r.id === range) label = r.label; });
    var d = reportData(range);
    var h = '<div class="seg">';
    RANGES.forEach(function (r) {
      h += '<button class="' + (r.id === range ? 'on' : '') + '" data-act="range" data-range="' + r.id + '">' + r.label + '</button>';
    });
    h += '</div>';
    h += '<section class="profit-card' + (d.net < 0 ? ' neg' : '') + '">';
    h += '<div class="pc-label">صافي الربح · ' + label + '</div>';
    h += '<div class="pc-value">' + fmt(d.net) + '<span class="cur">ج.م</span></div>';
    h += '<div class="pc-split">';
    h += '<div><span>أرباح المبيعات</span><b>' + fmt(d.gross) + '</b></div>';
    h += '<div><span>مصاريف الشحن</span><b>' + fmt(d.shipping) + '</b></div>';
    h += '</div></section>';
    h += '<div class="section-head"><span>الربح لكل منتج</span></div>';
    if (!d.rows.length) return h + '<div class="empty">مفيش مبيعات في الفترة دي.</div>';
    h += '<div class="list">';
    d.rows.forEach(function (r) {
      h += '<div class="row">' +
        '<div class="row-main"><b>' + esc(r.name) + '</b><span class="muted">الكمية ' + fmt(r.qty) + '</span></div>' +
        '<div class="row-side"><b class="' + (r.profit < 0 ? 'neg' : 'pos') + '">' + fmt(r.profit) + '</b></div>' +
        '</div>';
    });
    h += '</div>';
    return h;
  }

  /* ---------------- render dispatch ---------------- */
  function render() {
    var el = document.getElementById('screen');
    if (!el) return;
    var html = ui.tab === 'sale' ? saleHTML()
      : ui.tab === 'products' ? productsHTML()
      : ui.tab === 'expenses' ? expensesHTML()
      : ui.tab === 'report' ? reportHTML()
      : homeHTML();
    el.innerHTML = html;
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('on', tabs[i].getAttribute('data-tab') === ui.tab);
    }
  }

  function setTab(tab) {
    ui.tab = tab;
    if (tab === 'sale') { ui.saleProductId = null; ui.saleQty = 1; ui.salePrice = ''; ui.pick = ''; }
    render();
    try { window.scrollTo(0, 0); } catch (e) { }
  }


  /* ---------------- sheets ---------------- */
  function openSheet(html) {
    var wrap = document.getElementById('sheetWrap');
    var sheet = document.getElementById('sheet');
    if (!wrap || !sheet) return;
    sheet.innerHTML = html;
    wrap.hidden = false;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('sheet-open');
  }
  function closeSheet() {
    var wrap = document.getElementById('sheetWrap');
    var sheet = document.getElementById('sheet');
    if (wrap) wrap.hidden = true;
    if (sheet) sheet.innerHTML = '';
    document.body.style.overflow = '';
    document.body.classList.remove('sheet-open');
  }

  function openProductSheet(id) {
    var p = id ? find('products', id) : null;
    var h = '<div class="sheet-handle"></div><h3>' + (p ? 'تعديل منتج' : 'منتج جديد') + '</h3>' +
      '<div class="field"><label>اسم المنتج</label><input class="input" id="pName" value="' + esc(p ? p.name : '') + '" placeholder="مثال: شاي 250 جم"></div>';
    if (p) {
      h += '<div class="field"><label>الكمية المتاحة</label><input class="input num" id="pQty" inputmode="numeric" value="' + p.qty + '"></div>' +
        '<p class="sheet-note">متوسط التكلفة ' + fmt(costOf(p)) + ' ج.م، وبيتغيّر من التوريد.</p>';
    } else {
      h += '<div class="field"><label>سعر الشراء</label><input class="input num" id="pBuy" inputmode="decimal" placeholder="0"></div>' +
        '<div class="field"><label>الكمية</label><input class="input num" id="pQty" inputmode="numeric" placeholder="0"></div>';
    }
    h += '<div class="sheet-actions"><button class="cta" style="margin:0" data-act="save-product" data-id="' + (p ? p.id : '') + '">حفظ</button></div>';
    openSheet(h);
    var n = document.getElementById('pName');
    if (n) n.focus();
  }

  function openProductActions(id) {
    var p = find('products', id);
    if (!p) return;
    openSheet('<div class="sheet-handle"></div><h3>' + esc(p.name) + '</h3>' +
      '<p class="sheet-note">المتاح ' + p.qty + ' · متوسط التكلفة ' + fmt(costOf(p)) + ' ج.م</p>' +
      '<div class="sheet-actions">' +
      '<button class="btn-soft" style="height:48px" data-act="supply-product" data-id="' + p.id + '">توريد كمية</button>' +
      '<button class="btn-line" data-act="edit-product" data-id="' + p.id + '">تعديل البيانات</button>' +
      '<button class="btn-danger" data-act="ask-del-product" data-id="' + p.id + '">حذف المنتج</button>' +
      '</div>');
  }

  function openSupplySheet(id) {
    var p = find('products', id);
    if (!p) return;
    ui.supplyId = p.id;
    var avg = costOf(p);
    openSheet('<div class="sheet-handle"></div><h3>توريد · ' + esc(p.name) + '</h3>' +
      '<p class="sheet-note">المتاح دلوقت: ' + p.qty + ' · متوسط التكلفة ' + fmt(avg) + ' ج.م</p>' +
      '<div class="field"><label>الكمية الجديدة</label><input class="input num" id="sQty" inputmode="numeric" placeholder="0"></div>' +
      '<div class="field"><label>سعر الشراء للواحدة</label><input class="input num" id="sPrice" inputmode="decimal" value="' + avg + '"></div>' +
      '<div class="hint-box" id="avgPreview">متوسط التكلفة بعد التوريد: ' + fmt(avg) + ' ج.م</div>' +
      '<div class="sheet-actions"><button class="cta" style="margin:0" data-act="save-supply" data-id="' + p.id + '">أضف للتوريد</button></div>');
    var q = document.getElementById('sQty');
    if (q) q.focus();
  }

  function updateAvgPreview() {
    var p = find('products', ui.supplyId);
    var box = document.getElementById('avgPreview');
    if (!p || !box) return;
    var qEl = document.getElementById('sQty');
    var pEl = document.getElementById('sPrice');
    var q = Math.max(0, Math.floor(num(qEl ? qEl.value : 0)));
    var price = num(pEl ? pEl.value : 0);
    var oldQty = Math.max(0, num(p.qty));
    var oldAvg = costOf(p);
    var newQty = oldQty + q;
    var avg = (q > 0 && newQty > 0) ? ((oldQty * oldAvg) + (q * price)) / newQty : oldAvg;
    box.textContent = 'متوسط التكلفة بعد التوريد: ' + fmt(avg) + ' ج.م';
  }

  function openExpenseSheet() {
    openSheet('<div class="sheet-handle"></div><h3>مصاريف شحن</h3>' +
      '<div class="field"><label>المبلغ</label><input class="input num" id="eAmt" inputmode="decimal" placeholder="0"></div>' +
      '<div class="field"><label>ملاحظة (اختياري)</label><input class="input" id="eNote" placeholder="مثال: شحن من المخزن"></div>' +
      '<div class="sheet-actions"><button class="cta" style="margin:0" data-act="save-expense">حفظ</button></div>');
    var a = document.getElementById('eAmt');
    if (a) a.focus();
  }

  function openConfirm(title, note, act, id, label) {
    openSheet('<div class="sheet-handle"></div><h3>' + esc(title) + '</h3>' +
      '<p class="sheet-note">' + esc(note) + '</p>' +
      '<div class="sheet-actions row2">' +
      '<button class="btn-danger" data-act="' + act + '" data-id="' + id + '">' + esc(label) + '</button>' +
      '<button class="btn-line" data-act="close-sheet">إلغاء</button></div>');
  }

  function openSyncSheet() {
    var s = (window.Sync && window.Sync.state) ? window.Sync.state : { user: null, status: 'local', lastSync: 0 };
    if (s.user) {
      openSheet('<div class="sheet-handle"></div><h3>المزامنة</h3>' +
        '<p class="sheet-note">الحساب: ' + esc(s.user.email || '') + '</p>' +
        '<p class="sheet-note">' + esc(syncLine(s)) + '</p>' +
        '<div class="sheet-actions">' +
        '<button class="btn-soft" style="height:48px" data-act="sync-now">مزامنة الآن</button>' +
        '<button class="btn-line" data-act="do-logout">تسجيل الخروج</button></div>');
      return;
    }
    openSheet('<div class="sheet-handle"></div><h3>المزامنة بين الأجهزة</h3>' +
      '<p class="sheet-note">سجّل بنفس الحساب على كل جهاز، والبيانات تتزامن لوحدها.</p>' +
      '<div class="field"><label>الإيميل</label><input class="input" id="syncEmail" type="email" inputmode="email" dir="ltr" autocomplete="username"></div>' +
      '<div class="field"><label>الباسورد</label><input class="input" id="syncPass" type="password" dir="ltr" autocomplete="current-password"></div>' +
      '<div class="sheet-actions row2">' +
      '<button class="cta" style="margin:0" data-act="do-login">دخول</button>' +
      '<button class="btn-line" data-act="do-signup">حساب جديد</button></div>' +
      '<p class="sheet-note">لو مش عايز مزامنة دلوقت، اقفل الشاشة دي والبرنامج هيشتغل على الجهاز بس، وتقدر تسجّل بعدين من نفس الزرار.</p>');
  }

  function syncLine(s) {
    if (s.status === 'error') return 'المزامنة متوقفة: ' + (s.err || 'مشكلة في الاتصال بـ Firebase');
    if (s.status === 'syncing') return 'بيزامن دلوقت…';
    if (!s.online) return 'الجهاز أوفلاين، هيزامن أول ما النت يرجع';
    if (s.lastSync) return 'آخر مزامنة: ' + new Date(s.lastSync).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    return 'متصل وجاهز للمزامنة';
  }

  /* ---------------- toast ---------------- */
  var toastTimer = null;
  function toast(msg, bad) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (bad ? ' bad' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  /* ---------------- events ---------------- */
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    var id = el.getAttribute('data-id') || '';

    if (act === 'tab') { setTab(el.getAttribute('data-tab')); return; }
    if (act === 'range') { ui.range = el.getAttribute('data-range') || 'today'; render(); return; }
    if (act === 'new-sale') { setTab('sale'); return; }
    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'open-sync') { openSyncSheet(); return; }

    if (act === 'pick-product') {
      var p = find('products', id);
      if (!p) return;
      if (p.qty <= 0) { toast('الكمية خلصت، اعمل توريد الأول', true); return; }
      ui.saleProductId = id; ui.saleQty = 1;
      ui.salePrice = String(p.lastSell != null ? p.lastSell : p.buyPrice);
      render();
      return;
    }
    if (act === 'back-picker') { ui.saleProductId = null; ui.saleQty = 1; ui.salePrice = ''; render(); return; }
    if (act === 'qty-inc') {
      var pp = find('products', ui.saleProductId);
      if (!pp) return;
      ui.saleQty = Math.min(pp.qty, ui.saleQty + 1); render(); return;
    }
    if (act === 'qty-dec') { ui.saleQty = Math.max(1, ui.saleQty - 1); render(); return; }
    if (act === 'save-sale') {
      var priceEl = document.getElementById('salePrice');
      var res = recordSale(ui.saleProductId, ui.saleQty, priceEl ? priceEl.value : ui.salePrice);
      if (!res.ok) { toast(res.error, true); return; }
      ui.saleProductId = null; ui.saleQty = 1; ui.salePrice = ''; ui.pick = '';
      setTab('home');
      toast('تم تسجيل البيع');
      return;
    }
    if (act === 'del-sale') { openConfirm('حذف البيع؟', 'الكمية هترجع للمخزون والربح هيتعدل.', 'do-del-sale', id, 'احذف'); return; }
    if (act === 'do-del-sale') { deleteSale(id); closeSheet(); render(); toast('تم حذف البيع'); return; }

    if (act === 'new-product') { openProductSheet(null); return; }
    if (act === 'row-product' || act === 'edit-product') { openProductActions(id); return; }
    if (act === 'save-product') {
      var nameEl = document.getElementById('pName');
      var buyEl = document.getElementById('pBuy');
      var qtyEl = document.getElementById('pQty');
      var r = id
        ? updateProduct(id, { name: nameEl.value, qty: qtyEl.value })
        : addProduct(nameEl.value, buyEl ? buyEl.value : 0, qtyEl.value);
      if (!r.ok) { toast(r.error, true); return; }
      closeSheet(); render(); toast('تم الحفظ');
      return;
    }
    if (act === 'supply-product') { openSupplySheet(id); return; }
    if (act === 'save-supply') {
      var sq = document.getElementById('sQty');
      var sp = document.getElementById('sPrice');
      var rs = supplyProduct(id, sq ? sq.value : 0, sp ? sp.value : 0);
      if (!rs.ok) { toast(rs.error, true); return; }
      closeSheet(); render(); toast('تم التوريد');
      return;
    }
    if (act === 'ask-del-product') {
      openConfirm('حذف المنتج؟', 'المنتج هيختفي من القائمة. المبيعات القديمة وربحها مش هيتأثروا.', 'do-del-product', id, 'احذف');
      return;
    }
    if (act === 'do-del-product') { deleteProduct(id); closeSheet(); render(); toast('تم حذف المنتج'); return; }

    if (act === 'new-expense') { openExpenseSheet(); return; }
    if (act === 'save-expense') {
      var ea = document.getElementById('eAmt');
      var en = document.getElementById('eNote');
      var re = addExpense(ea ? ea.value : 0, en ? en.value : '');
      if (!re.ok) { toast(re.error, true); return; }
      closeSheet(); render(); toast('تم تسجيل المصاريف');
      return;
    }
    if (act === 'del-expense') { openConfirm('حذف المصاريف؟', 'المبلغ هيتشال من حساب الربح.', 'do-del-expense', id, 'احذف'); return; }
    if (act === 'do-del-expense') { deleteExpense(id); closeSheet(); render(); toast('تم الحذف'); return; }

    if (act === 'do-login' || act === 'do-signup') {
      var em = document.getElementById('syncEmail');
      var pw = document.getElementById('syncPass');
      if (!em || !pw) return;
      if (!window.Sync) { toast('المزامنة مش متاحة', true); return; }
      toast('بيتم الاتصال…');
      var pr = act === 'do-login' ? window.Sync.signIn(em.value, pw.value) : window.Sync.signUp(em.value, pw.value);
      pr.then(function () { closeSheet(); toast('تم تسجيل الدخول'); })
        .catch(function (err) { toast(window.Sync.explain(err), true); });
      return;
    }
    if (act === 'do-logout') {
      if (window.Sync) window.Sync.signOut();
      closeSheet(); toast('تم تسجيل الخروج، البيانات فضلت على الجهاز');
      return;
    }
    if (act === 'sync-now') {
      if (window.Sync) window.Sync.now();
      closeSheet(); toast('جاري المزامنة');
      return;
    }
  });

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!t) return;
    if (t.id === 'pickInput') {
      ui.pick = t.value;
      var list = document.getElementById('pickList');
      if (list) list.innerHTML = pickListHTML();
    }
    if (t.id === 'salePrice') { ui.salePrice = t.value; }
    if (t.id === 'sQty' || t.id === 'sPrice') { updateAvgPreview(); }
  });

  /* ---------------- boot ---------------- */
  function seedDemo() {
    if (live(state.products).length || live(state.sales).length) return;
    var a = addProduct('شاي العروسة 250 جم', 32, 40).product;
    var b = addProduct('سكر ناعم 1 كجم', 26, 25).product;
    var c = addProduct('بن تركي 200 جم', 48, 12).product;
    recordSale(a.id, 3, 45);
    recordSale(b.id, 2, 33);
    recordSale(c.id, 1, 65);
    addExpense(40, 'شحن من المخزن');
    supplyProduct(a.id, 20, 40);
  }

  function boot() {
    loadLocal();
    migrate();
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('demo') === '1') seedDemo();
    } catch (e) { }
    render();
    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0 && !/[?&]app=1/.test(location.search)) {
      try { navigator.serviceWorker.register('./sw.js').catch(function () { }); } catch (e) { }
    }
  }

  window.App = {
    state: state, totals: totals,
    addProduct: addProduct, updateProduct: updateProduct, supplyProduct: supplyProduct, deleteProduct: deleteProduct,
    recordSale: recordSale, deleteSale: deleteSale,
    addExpense: addExpense, deleteExpense: deleteExpense,
    applyRemote: applyRemote, setTab: setTab, render: render, toast: toast, seedDemo: seedDemo, migrate: migrate, costOf: costOf,
    report: reportData, setRange: function (r) { ui.range = r; render(); },
    reset: function () {
      state.products = []; state.sales = []; state.expenses = []; state.supplies = [];
      try { localStorage.removeItem(LS_KEY); } catch (e) { }
      render();
    },
    _ui: ui
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
