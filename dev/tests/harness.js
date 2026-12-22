/* Test harness: runs the real app.js + sync.js in a sandboxed "device"
   against a shared fake Firestore, so two devices can be exercised for real. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeStorage(initial) {
  const map = new Map(initial ? Object.entries(initial) : []);
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _dump: () => Object.fromEntries(map),
  };
}

function makeEl(id) {
  const el = {
    id, innerHTML: '', value: '', textContent: '', className: '', hidden: false,
    style: {}, attrs: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    focus() {}, getAttribute(k) { return this.attrs[k] != null ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {},
  };
  return el;
}

function makeDom() {
  const els = new Map();
  const doc = {
    readyState: 'complete',
    body: { style: {}, classList: { add() {}, remove() {}, toggle() {} } },
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    querySelectorAll() { return []; },
    createElement() { return makeEl('tmp'); },
    addEventListener() {},
  };
  return { doc, els };
}

/* ---------------- fake Firestore shared by the devices ---------------- */
function makeCloud() {
  const data = new Map();          // coll -> Map(id -> doc)
  const subs = [];                 // {coll, cb, err}
  const collMap = (c) => { if (!data.has(c)) data.set(c, new Map()); return data.get(c); };
  const snapshot = (c) => ({
    docs: Array.from(collMap(c).values()).map((d) => ({ data: () => JSON.parse(JSON.stringify(d)) })),
  });
  const notify = (c) => subs.filter((s) => s.coll === c).forEach((s) => s.cb(snapshot(c)));
  return {
    data, collMap,
    count(coll) { return collMap(coll).size; },
    ids(coll) { return Array.from(collMap(coll).keys()).sort(); },
    subscribe(coll, cb, errCb) {
      const s = { coll, cb, errCb };
      subs.push(s);
      setTimeout(() => { if (subs.includes(s)) cb(snapshot(coll)); }, 0);
      return () => { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); };
    },
    write(coll, id, doc) {
      collMap(coll).set(id, JSON.parse(JSON.stringify(doc)));
      setTimeout(() => notify(coll), 0);
    },
    read(coll, id) { return collMap(coll).get(id); },
  };
}

/* ---------------- one device ---------------- */
function makeDevice(opts) {
  const appDir = opts.appDir;
  const cloud = opts.cloud;
  const storage = opts.storage || makeStorage();
  const { doc, els } = makeDom();
  const listeners = { online: [], offline: [] };
  let authCb = null;
  let currentUser = opts.user || null;

  const authApi = {
    onAuthStateChanged(cb) { authCb = cb; setTimeout(() => cb(currentUser), 0); },
    setPersistence() { return Promise.resolve(); },
    signInWithEmailAndPassword(email, pass) {
      currentUser = { uid: opts.uid || 'uid-test', email };
      if (authCb) setTimeout(() => authCb(currentUser), 0);
      return Promise.resolve(currentUser);
    },
    createUserWithEmailAndPassword(email) { return this.signInWithEmailAndPassword(email, 'x'); },
    signOut() { currentUser = null; if (authCb) setTimeout(() => authCb(null), 0); return Promise.resolve(); },
    Auth: { Persistence: { LOCAL: 'local' } },
  };

  const authFn = function () { return authApi; };
  authFn.Auth = { Persistence: { LOCAL: 'local' } };

  const firebaseApi = {
    apps: [],
    initializeApp() { this.apps.push({}); },
    auth: authFn,
    firestore() {
      return {
        enablePersistence() { return Promise.resolve(); },
        collection(root) {
          return {
            doc(uid) {
              return {
                collection(coll) {
                  return {
                    onSnapshot(cb, errCb) { return cloud.subscribe(coll, cb, errCb); },
                    doc(id) {
                      return { set(data) { cloud.write(coll, id, data); return Promise.resolve(); } };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise, URLSearchParams, Intl, Date, Math, JSON,
    localStorage: storage,
    document: doc,
    navigator: { onLine: opts.online === false ? false : true, userAgent: 'test' },
    location: { search: opts.search || '', protocol: 'https:' },
    firebase: firebaseApi,
    FIREBASE_CONFIG: { apiKey: 'fake-key', projectId: 'fake' },
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = (type, fn) => { if (listeners[type]) listeners[type].push(fn); };
  sandbox.window.scrollTo = () => {};

  const ctx = vm.createContext(sandbox);
  const run = (file) => {
    const src = fs.readFileSync(path.join(appDir, file), 'utf8');
    vm.runInContext(src, ctx, { filename: file });
  };
  run('app.js');
  run('sync.js');

  return {
    sandbox, ctx, els, storage, cloud, listeners,
    App: sandbox.window.App,
    Sync: sandbox.window.Sync,
    setOnline(v) {
      sandbox.navigator.onLine = v;
      (v ? listeners.online : listeners.offline).forEach((f) => f());
    },
    signIn(email) { return sandbox.window.Sync.signIn(email || 'kero@test.local', 'secret123'); },
    text() { return els.get('screen') ? els.get('screen').innerHTML : ''; },
  };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

module.exports = { makeDevice, makeCloud, makeStorage, tick };
