/* نوت مبيعات — sync.js
   المزامنة بين الأجهزة على Firebase (نفس مشروع Firebase بتاع تالي، بس بيانات في مكان منفصل تمامًا).
   لو مفيش حساب أو مفيش نت، البرنامج بيفضل شغال على الجهاز عادي. */
(function () {
  'use strict';

  var COLLS = ['products', 'sales', 'expenses', 'supplies'];
  var ROOT = 'salesnote';            // مسار منفصل عن بيانات تالي (shops/...)
  var cfg = window.FIREBASE_CONFIG || null;
  var S = { user: null, status: 'local', err: '', lastSync: 0, online: navigator.onLine !== false };
  var auth = null, db = null, unsubs = [];
  var first = { products: true, sales: true, expenses: true, supplies: true };

  /* ---------------- chip ---------------- */
  function chip() {
    var wrap = document.getElementById('syncChip');
    var text = document.getElementById('syncText');
    if (!wrap || !text) return;
    var label = 'على الجهاز', cls = 'local';
    if (!S.online) { label = 'غير متصل'; cls = 'off'; }
    if (S.user) {
      if (S.status === 'error') { label = 'مزامنة متوقفة'; cls = 'err'; }
      else if (S.status === 'syncing') { label = 'بيزامن…'; cls = 'sync'; }
      else if (S.status === 'ok') { label = 'متزامن'; cls = 'ok'; }
      else { label = 'متصل'; cls = 'sync'; }
    }
    text.textContent = label;
    wrap.className = 'chip ' + cls;
  }

  /* ---------------- firebase boot ---------------- */
  function init() {
    if (!window.firebase || !cfg || !cfg.apiKey) { chip(); return; }
    try {
      if (!firebase.apps.length) firebase.initializeApp(cfg);
      auth = firebase.auth();
      db = firebase.firestore();
      try { db.enablePersistence({ synchronizeTabs: true }).catch(function () { }); } catch (e) { }
      auth.onAuthStateChanged(function (u) {
        S.user = u || null;
        if (u) { attach(); }
        else { detach(); S.status = 'local'; S.lastSync = 0; chip(); }
      });
    } catch (e) {
      S.status = 'error'; S.err = (e && e.message) || 'firebase'; chip();
    }
  }

  function attach() {
    detach();
    if (!db || !S.user) return;
    S.status = 'syncing'; chip();
    COLLS.forEach(function (coll) {
      var un = db.collection(ROOT).doc(S.user.uid).collection(coll).onSnapshot(function (snap) {
        var docs = snap.docs.map(function (d) { return d.data(); });
        try { window.App.applyRemote(coll, docs, { first: first[coll] }); } catch (e) { }
        first[coll] = false;
        S.status = 'ok'; S.lastSync = Date.now(); chip();
      }, function (err) {
        S.status = 'error';
        S.err = (err && (err.code || err.message)) || 'permission-denied';
        chip();
      });
      unsubs.push(un);
    });
  }

  function detach() {
    unsubs.forEach(function (u) { try { u(); } catch (e) { } });
    unsubs = [];
    first = { products: true, sales: true, expenses: true, supplies: true };
  }

  /* ---------------- write ---------------- */
  function push(coll, rec) {
    if (!S.user || !db || !rec || !rec.id) return;
    var data = {};
    Object.keys(rec).forEach(function (k) { if (rec[k] !== undefined) data[k] = rec[k]; });
    db.collection(ROOT).doc(S.user.uid).collection(coll).doc(rec.id).set(data, { merge: true })
      .then(function () { S.lastSync = Date.now(); if (S.status !== 'ok') { S.status = 'ok'; chip(); } })
      .catch(function (err) {
        S.status = 'error';
        S.err = (err && (err.code || err.message)) || 'write-failed';
        chip();
      });
  }

  /* ---------------- auth ---------------- */
  function signIn(email, pass) {
    if (!auth) return Promise.reject(new Error('auth/not-ready'));
    return auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL)
      .catch(function () { })
      .then(function () { return auth.signInWithEmailAndPassword(String(email || '').trim(), String(pass || '')); });
  }
  function signUp(email, pass) {
    if (!auth) return Promise.reject(new Error('auth/not-ready'));
    return auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL)
      .catch(function () { })
      .then(function () { return auth.createUserWithEmailAndPassword(String(email || '').trim(), String(pass || '')); });
  }
  function signOut() {
    if (!auth) return Promise.resolve();
    return auth.signOut().catch(function () { });
  }
  function now() {
    if (!S.user) return;
    S.status = 'syncing'; chip();
    COLLS.forEach(function (coll) {
      (window.App.state[coll] || []).forEach(function (rec) { push(coll, rec); });
    });
    S.lastSync = Date.now();
  }

  function explain(err) {
    var code = (err && (err.code || err.message)) || '';
    var map = {
      'auth/invalid-email': 'الإيميل مش مكتوب صح',
      'auth/missing-password': 'اكتب الباسورد',
      'auth/weak-password': 'الباسورد لازم 6 حروف أو أرقام على الأقل',
      'auth/email-already-in-use': 'الإيميل ده معمول له حساب، اعمل دخول',
      'auth/wrong-password': 'الإيميل أو الباسورد غلط',
      'auth/user-not-found': 'مفيش حساب بالإيميل ده',
      'auth/invalid-credential': 'الإيميل أو الباسورد غلط',
      'auth/invalid-login-credentials': 'الإيميل أو الباسورد غلط',
      'auth/network-request-failed': 'النت مش شغال',
      'auth/operation-not-allowed': 'تسجيل الدخول بالإيميل مش مفعّل في Firebase',
      'auth/too-many-requests': 'محاولات كتير، استنى شوية وحاول تاني',
      'auth/not-ready': 'المزامنة لسه بتحمّل، حاول تاني',
      'permission-denied': 'محتاج صلاحية salesnote في Firebase rules'
    };
    return map[code] || ('حصلت مشكلة: ' + code);
  }

  window.addEventListener('online', function () { S.online = true; chip(); now(); });
  window.addEventListener('offline', function () { S.online = false; chip(); });

  window.Sync = { state: S, push: push, signIn: signIn, signUp: signUp, signOut: signOut, now: now, explain: explain, chip: chip };
  window.Sync.__init = init;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
