/* Functional tests for the Sales Note app itself (single device, no cloud).
   Usage: node tests/app.test.js <appDir> */
'use strict';
const { makeDevice, makeCloud, makeStorage, tick } = require('./harness');

const appDir = process.argv[2] || __dirname + '/../app';
let pass = 0, fail = 0;
const out = [];
function ok(name, cond, detail) {
  if (cond) { pass++; out.push('  ok   ' + name); }
  else { fail++; out.push('  FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}
function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), 'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)); }
function near(name, got, want, eps) { ok(name, Math.abs(got - want) < (eps || 1e-6), 'got ' + got + ' want ' + want); }

function device(storage) { return makeDevice({ appDir, cloud: makeCloud(), storage }); }

function run() {
  /* ---------- products ---------- */
  const A = device();
  ok('reject empty product name', A.App.addProduct('   ', 10, 5).ok === false);
  const p = A.App.addProduct('سكر 1 كجم', 26, 25).product;
  eq('product keeps buy price as average', A.App.costOf(p), 26);
  eq('product stock', p.qty, 25);
  eq('opening supply created', A.App.state.supplies.length, 1);
  eq('opening supply price', A.App.state.supplies[0].unitPrice, 26);

  /* ---------- supply at a different price ---------- */
  ok('reject zero supply qty', A.App.supplyProduct(p.id, 0, 30).ok === false);
  ok('reject zero supply price', A.App.supplyProduct(p.id, 5, 0).ok === false);
  const s1 = A.App.supplyProduct(p.id, 25, 36);
  near('weighted average 25@26 + 25@36 = 31', A.App.costOf(s1.product), 31);
  eq('stock after supply', s1.product.qty, 50);
  const s2 = A.App.supplyProduct(p.id, 50, 16);
  near('weighted average 50@31 + 50@16 = 23.5', A.App.costOf(s2.product), 23.5);
  eq('three supply records', A.App.state.supplies.length, 3);
  eq('each supply keeps its own price', A.App.state.supplies.map((x) => x.unitPrice), [26, 36, 16]);

  /* ---------- sales ---------- */
  const bad = A.App.recordSale(p.id, 999, 40);
  ok('block selling more than stock', bad.ok === false, JSON.stringify(bad));
  ok('reject zero sell price', A.App.recordSale(p.id, 1, 0).ok === false);
  const sale = A.App.recordSale(p.id, 10, 40);
  near('profit uses average at sale time (40-23.5)*10', sale.sale.profit, 165);
  eq('stock after sale', A.App.state.products[0].qty, 90);
  eq('last sell price remembered', A.App.state.products[0].lastSell, 40);

  /* a later supply must not rewrite profit already earned */
  A.App.supplyProduct(p.id, 10, 100);
  eq('past profit unchanged after a later supply', A.App.state.sales[0].profit, 165);
  near('average moved for future sales', A.App.costOf(A.App.state.products[0]), (90 * 23.5 + 10 * 100) / 100);

  /* ---------- expenses and net ---------- */
  ok('reject zero expense', A.App.addExpense(0, '').ok === false);
  const e = A.App.addExpense(40, 'شحن من المخزن').expense;
  eq('totals: gross', A.App.totals().gross, 165);
  eq('totals: shipping', A.App.totals().shipping, 40);
  eq('totals: net', A.App.totals().net, 125);
  A.App.deleteExpense(e.id);
  eq('net after deleting expense', A.App.totals().net, 165);
  A.App.addExpense(200, 'شحن تقيل');
  ok('negative net when shipping beats profit', A.App.totals().net < 0);

  /* ---------- deletes ---------- */
  const sale2 = A.App.recordSale(p.id, 5, 50).sale;
  const before = A.App.state.products[0].qty;
  A.App.deleteSale(sale2.id);
  eq('deleting a sale returns the stock', A.App.state.products[0].qty, before + 5);
  eq('deleted sale leaves the totals', A.App.state.sales.filter((s) => !s.deleted).length, 1);

  const p2 = A.App.addProduct('بن 200 جم', 48, 10).product;
  A.App.recordSale(p2.id, 1, 65);
  A.App.deleteProduct(p2.id);
  ok('deleted product hidden from state consumers', A.App.state.products.find((x) => x.id === p2.id).deleted === true);
  eq('old sales of a deleted product keep their profit', A.App.state.sales.filter((s) => s.productId === p2.id)[0].profit, 17);
  ok('cannot sell a deleted product', A.App.recordSale(p2.id, 1, 70).ok === false);

  /* ---------- quantity edit is an adjustment, not a price change ---------- */
  const p3 = A.App.addProduct('شاي', 10, 20).product;
  const avgBefore = A.App.costOf(p3);
  A.App.updateProduct(p3.id, { qty: 30 });
  eq('stock edited up', A.App.state.products.find((x) => x.id === p3.id).qty, 30);
  near('average unchanged by a quantity edit', A.App.costOf(A.App.state.products.find((x) => x.id === p3.id)), avgBefore);
  const adj = A.App.state.supplies.filter((s) => s.productId === p3.id);
  eq('adjustment recorded as a supply', [adj.length, adj[1].qty], [2, 10]);

  /* ---------- report ---------- */
  const rep = A.App.report('today');
  ok('report counts today sales', rep.count >= 1, JSON.stringify(rep.count));
  eq('report net = gross - shipping', rep.net, rep.gross - rep.shipping);
  ok('report has a row per product', rep.rows.length >= 1);
  ok('report row for deleted product keeps its name', rep.rows.some((r) => r.name === 'بن 200 جم'));
  const repAll = A.App.report('all');
  ok('all-time report includes everything', repAll.count >= rep.count);

  /* ---------- rendering ---------- */
  A.App.setTab('home');
  ok('home shows the net profit card', A.text().indexOf('صافي الربح') !== -1);
  ok('home shows the new-sale button', A.text().indexOf('بيع جديد') !== -1);
  ok('home lists the recent sale', A.text().indexOf('سكر 1 كجم') !== -1);
  A.App.setTab('products');
  ok('products screen shows average cost', A.text().indexOf('متوسط التكلفة') !== -1);
  A.App.setTab('report');
  ok('report screen shows per-product profit', A.text().indexOf('الربح لكل منتج') !== -1);
  A.App.setTab('expenses');
  ok('expenses screen shows the shipping total', A.text().indexOf('إجمالي مصاريف الشحن') !== -1);
  ok('no sale screen shows profit', (A.App.setTab('sale'), A.text().indexOf('الربح') === -1));

  /* ---------- persistence across a reboot ---------- */
  const storage = A.storage;
  const B = device(storage);
  eq('reboot keeps products', B.App.state.products.length, A.App.state.products.length);
  eq('reboot keeps supplies', B.App.state.supplies.length, A.App.state.supplies.length);
  eq('reboot keeps the same net', B.App.totals().net, A.App.totals().net);

  /* ---------- legacy migration, once ---------- */
  const legacyState = {
    products: [{ id: 'old1', name: 'منتج قديم', buyPrice: 5, qty: 10, ts: 1000, updatedAt: 1000, deleted: false }],
    sales: [], expenses: [], supplies: [],
  };
  const L = device(makeStorage({ 'salesnote-v1': JSON.stringify(legacyState) }));
  eq('legacy product gets an average', L.App.state.products[0].avgCost, 5);
  eq('legacy product gets one opening supply', L.App.state.supplies.length, 1);
  eq('opening supply uses its own price and qty', [L.App.state.supplies[0].qty, L.App.state.supplies[0].unitPrice], [10, 5]);
  L.App.migrate();
  L.App.migrate();
  eq('migrating again adds nothing', L.App.state.supplies.length, 1);

  /* ---------- reset ---------- */
  A.App.reset();
  eq('reset clears products', A.App.state.products.length, 0);
  eq('reset clears supplies', A.App.state.supplies.length, 0);
  eq('reset clears the stored copy', A.storage.getItem('salesnote-v1'), null);

  console.log(out.join('\n'));
  console.log('\n' + pass + '/' + (pass + fail) + ' passed' + (fail ? '  <<< ' + fail + ' FAILED' : ''));
  process.exit(fail ? 1 : 0);
}

run();
