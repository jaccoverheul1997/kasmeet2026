// Database op het apparaat zelf (IndexedDB). Werkt zonder internet.
// Een meting en haar logregel gaan altijd samen in een transactie: allebei of geen van beide.

let db;
const klaar = (tx) => new Promise((ja, nee) => {
  tx.oncomplete = () => ja();
  tx.onabort = tx.onerror = () => nee(tx.error || new Error('Opslaan is mislukt'));
});
const vraag = (r) => new Promise((ja, nee) => { r.onsuccess = () => ja(r.result); r.onerror = () => nee(r.error); });
const schrijf = (stores) => db.transaction(stores, 'readwrite', { durability: 'strict' });

export async function open(naam = 'kasmeet') {
  const r = indexedDB.open(naam, 1);
  r.onupgradeneeded = () => {
    // Versie 1. Nieuwe versies voegen hieronder stappen toe en laten bestaande data staan.
    const d = r.result;
    d.createObjectStore('plannen', { keyPath: 'id' });
    d.createObjectStore('metingen', { keyPath: ['planId', 'key'] });
    d.createObjectStore('audit', { keyPath: 'id', autoIncrement: true }).createIndex('planId', 'planId');
  };
  db = await vraag(r);
  db.onversionchange = () => db.close();
}

const vanPlan = (id) => IDBKeyRange.bound([id], [id, []]);

export const plannen = () => vraag(db.transaction('plannen').objectStore('plannen').getAll());
export const aantalKlaar = (id) => vraag(db.transaction('metingen').objectStore('metingen').count(vanPlan(id)));

export async function laad(id) {
  const tx = db.transaction(['metingen', 'audit']);
  const [m, audit] = await Promise.all([
    vraag(tx.objectStore('metingen').getAll(vanPlan(id))),
    vraag(tx.objectStore('audit').index('planId').getAll(id)),
  ]);
  return { regs: new Map(m.map(({ planId, ...r }) => [r.key, r])), audit };
}

export async function bewaarPlan(plan, regs = [], audit = []) {
  const tx = schrijf(['plannen', 'metingen', 'audit']);
  tx.objectStore('plannen').put(plan);
  for (const r of regs) tx.objectStore('metingen').put({ ...r, planId: plan.id });
  for (const a of audit) tx.objectStore('audit').add({ ...a, planId: plan.id });
  await klaar(tx);
}

/** Geeft de geschreven meting en logregel terug, pas nadat de database heeft bevestigd. */
export async function bewaarMeting(planId, m, tijd = new Date().toISOString()) {
  const tx = schrijf(['metingen', 'audit']);
  const af = klaar(tx);
  const store = tx.objectStore('metingen');
  const oud = await vraag(store.get([planId, m.key]));
  const reg = { key: m.key, waarde: m.waarde, status: m.status, vlag: m.vlag, tijd, transcript: m.transcript, bron: m.bron };
  const regel = {
    key: m.key, tijd, actie: oud ? 'gewijzigd' : m.status, oud: oud?.waarde ?? null, nieuw: m.waarde,
    transcript: m.transcript, confidence: m.confidence, signalen: m.vlag, reden: m.bevestigd ? 'waarschuwing bevestigd' : '',
  };
  store.put({ ...reg, planId });
  tx.objectStore('audit').add({ ...regel, planId });
  await af;
  return { reg, regel };
}

export async function bewaarLog(planId, regel) {
  const r = { ...regel, tijd: new Date().toISOString() };
  const tx = schrijf(['audit']);
  tx.objectStore('audit').add({ ...r, planId });
  await klaar(tx);
  return r;
}

export async function verwijderPlan(id) {
  const tx = schrijf(['plannen', 'metingen', 'audit']);
  tx.objectStore('plannen').delete(id);
  tx.objectStore('metingen').delete(vanPlan(id));
  tx.objectStore('audit').index('planId').openCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
    const c = e.target.result;
    if (c) { c.delete(); c.continue(); }
  };
  await klaar(tx);
}
