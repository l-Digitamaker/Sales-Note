/* Two-device sync tests against the real app.js + sync.js.
   Usage: node tests/sync.test.js <appDir> */
'use strict';
const { makeDevice, makeCloud, makeStorage, tick } = require('./harness');

const appDir = process.argv[2] || __dirname + '/../app';
let pass = 0, fail = 0;
const results = [];
function ok(name, cond, detail) {
  if (cond) { pass++; results.push('  ok   ' + name); }
  else { fail++; results.push('  FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}
function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), 'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)); }

function freshDevice(cloud, storage) {
  const d = makeDevice({ appDir, cloud, storage });
  return d;
}

async function main() {
  const cloud = makeCloud();

  /* ---------- device A: the phone he starts with ---------- */
  const A = freshDevice(cloud);
  const p = A.App.addProduct('شاي 250 جم', 10, 100);
  ok('A: product added', p.ok, JSON.stringify(p));
  const pid = p.product.id;
  eq('A: opening supply recorded', A.App.state.supplies.length, 1);
  eq('A: opening supply qty/price', [A.App.state.supplies[0].qty, A.App.state.supplies[0].unitPrice], [100, 10]);

  const sup = A.App.supplyProduct(pid, 100, 20);
  eq('A: weighted average after 100@20', A.App.costOf(sup.product), 15);
  eq('A: stock after supply', A.App.state.products[0].qty, 200);
  eq('A: two supply records', A.App.state.supplies.length, 2);

  const sale = A.App.recordSale(pid, 10, 30);
  eq('A: profit uses average (30-15)*10', sale.sale.profit, 150);
  A.App.addExpense(40, 'شحن');
  eq('A: net = 150 - 40', A.App.totals().net, 110);

  /* ---------- A signs in: first snapshot uploads everything ---------- */
  await A.signIn('kero@test.local');
  await tick(60);
  eq('cloud: products', cloud.count('products'), 1);
  eq('cloud: sales', cloud.count('sales'), 1);
  eq('cloud: expenses', cloud.count('expenses'), 1);
  ok('cloud: supplies uploaded', cloud.count('supplies') >= 1, 'got ' + cloud.count('supplies'));
  eq('cloud: product doc carries qty/avgCost', [cloud.read('products', pid).qty, cloud.read('products', pid).avgCost], [190, 15]);

  /* ---------- device B: a second phone, same account ---------- */
  const Bstore = makeStorage();
  const B = freshDevice(cloud, Bstore);
  eq('B: starts empty', B.App.state.products.length, 0);
  await B.signIn('kero@test.local');
  await tick(80);
  eq('B: products synced', B.App.state.products.length, 1);
  eq('B: sales synced', B.App.state.sales.length, 1);
  eq('B: expenses synced', B.App.state.expenses.length, 1);
  eq('B: stock matches A', B.App.state.products[0].qty, 190);
  eq('B: average cost matches A', B.App.costOf(B.App.state.products[0]), 15);
  eq('B: net profit matches A', B.App.totals().net, 110);
  eq('B: supply history synced', B.App.state.supplies.length, A.App.state.supplies.length);

  /* ---------- device B reboots later (the phantom-supply trap) ---------- */
  const B2 = freshDevice(cloud, Bstore);
  await tick(60);
  eq('B2: supply history unchanged after reboot', B2.App.state.supplies.length, A.App.state.supplies.length);
  eq('B2: products still there offline', B2.App.state.products.length, 1);
  eq('B2: net profit still right', B2.App.totals().net, 110);

  /* ---------- B sells offline, then reconnects ---------- */
  const bSale = B.App.recordSale(pid, 5, 25);
  ok('B: offline sale accepted', bSale.ok);
  B.setOnline(false);
  await tick(20);
  B.setOnline(true);
  await tick(80);
  const seenOnA = A.App.state.sales.some((s) => s.id === bSale.sale.id);
  ok('A: sees the sale made on B', seenOnA);
  eq('A: stock after B sale', A.App.state.products[0].qty, 185);
  eq('B: stock after own sale', B.App.state.products[0].qty, 185);

  /* ---------- a supply added on B reaches A ---------- */
  const bSup = B.App.supplyProduct(pid, 100, 30);
  ok('B: supply accepted', bSup.ok);
  await tick(80);
  eq('A: sees supply record from B', A.App.state.supplies.length, 3);
  eq("A: average after B supply", A.App.costOf(A.App.state.products[0]), 20.2632);

  console.log(results.join('\n'));
  console.log('\n' + pass + '/' + (pass + fail) + ' passed' + (fail ? '  <<< ' + fail + ' FAILED' : ''));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('harness error:', e); process.exit(2); });
