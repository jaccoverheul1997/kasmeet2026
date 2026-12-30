// Domeinlogica van KasMeet. Geen scherm, microfoon of opslag: alles hier is los te testen.

export const SCHEMA = 1;

const kaal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const natuurlijk = new Intl.Collator('nl', { numeric: true, sensitivity: 'base' }).compare;
const hoofd = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Eenheden ----------
const EENHEDEN = {
  cm: ['cm', 'centimeter', 'centimeters'],
  mm: ['mm', 'millimeter', 'millimeters'],
  m: ['m', 'meter', 'meters'],
  g: ['g', 'gr', 'gram', 'grammen'],
  kg: ['kg', 'kilo', 'kilogram'],
  mg: ['mg', 'milligram'],
  '%': ['%', 'procent'],
  aantal: ['aantal', 'stuks', 'stuk'],
  'ja/nee': ['ja/nee', 'ja nee', 'ja-nee', 'j/n', '0/1', 'binair'],
};
const eenheidVan = (s) => {
  const k = kaal(s);
  // Ook uitgeschreven vormen, zoals "0=nee; 1=ja". Omgedraaid (0=ja) is bewust niet herkend.
  if (/^(0\s*=\s*nee\W+1\s*=\s*ja|1\s*=\s*ja\W+0\s*=\s*nee)$/.test(k)) return 'ja/nee';
  return Object.keys(EENHEDEN).find((e) => EENHEDEN[e].includes(k)) || String(s ?? '').trim();
};
const SPREEK = { cm: 'centimeter', mm: 'millimeter', m: 'meter', g: 'gram', kg: 'kilogram', mg: 'milligram', '%': 'procent', aantal: '', 'ja/nee': '' };
export const isBinair = (it) => it.eenheid === 'ja/nee';

// ---------- Getallen verstaan ----------
const GETAL = new Map();
{
  const e = ['nul', 'een', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien', 'veertien', 'vijftien', 'zestien', 'zeventien', 'achttien', 'negentien'];
  const t = [, , 'twintig', 'dertig', 'veertig', 'vijftig', 'zestig', 'zeventig', 'tachtig', 'negentig'];
  const onder100 = (n) => (n < 20 ? e[n] : (n % 10 ? e[n % 10] + 'en' : '') + t[Math.floor(n / 10)]);
  const vormen = (n) => {
    if (n < 100) return [onder100(n)];
    const uit = [];
    const samen = (basis, rest) => {
      if (!rest) uit.push(basis);
      else for (const r of vormen(rest)) { uit.push(basis + r); if (rest < 100) uit.push(basis + 'en' + r); }
    };
    if (n < 1000) {
      const h = Math.floor(n / 100);
      samen((h > 1 ? e[h] : '') + 'honderd', n % 100);
      if (h === 1) samen('eenhonderd', n % 100);
    } else {
      const d = Math.floor(n / 1000);
      samen((d > 1 ? e[d] : '') + 'duizend', n % 1000);
      if (n % 1000 >= 100 && n < 10000) samen(onder100(Math.floor(n / 100)) + 'honderd', n % 100);
    }
    return uit;
  };
  for (let n = 0; n < 10000; n++) for (const v of vormen(n)) if (!GETAL.has(v)) GETAL.set(v, n);
}
const geheel = (s) => {
  const k = s.replace(/\s+/g, '');
  if (/^\d+$/.test(k)) return /\d\s+\d/.test(s) ? null : +k; // "4 45" is dubbelzinnig
  return GETAL.has(k) ? GETAL.get(k) : null;
};
const cijfers = (s) => { // het deel na de komma, met behoud van voorloopnullen
  const w = s.trim().split(/\s+/);
  if (w.every((x) => /^\d+$/.test(x) || (GETAL.has(x) && GETAL.get(x) < 10))) {
    return w.map((x) => (/^\d+$/.test(x) ? x : GETAL.get(x))).join('');
  }
  const g = geheel(s);
  return g === null || g >= 1000 ? null : String(g);
};

/** Geeft {waarde} of {fout}. Bij twijfel altijd een fout, nooit een gok. */
export function parseGetal(tekst, eenheid = '', negatiefMag = false) {
  let s = kaal(tekst).replace(/[!?]/g, ' ').replace(/\.$/, '').replace(/\s+/g, ' ').trim();
  for (const [e, namen] of Object.entries(EENHEDEN)) {
    if (e === 'ja/nee') continue;
    const n = namen.find((x) => s.endsWith(' ' + x) || new RegExp(`\\d${x}$`).test(s));
    if (!n) continue;
    if (eenheid && e !== eenheid) return { fout: `Ik hoorde ${n}, maar verwacht ${SPREEK[eenheid] || eenheid}` };
    s = s.slice(0, -n.length).trim();
    break;
  }
  let teken = 1;
  const min = /^(?:min |minus |-\s*)(.+)$/.exec(s);
  if (min) { teken = -1; s = min[1]; }
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return { fout: 'Dit kan een duizendtal of een decimaal getal zijn' };
  s = s.replace(/^(\d+)\.(\d+)$/, '$1 komma $2').replace(/,/g, ' komma ').replace(/\bpunt\b/g, 'komma');
  const d = s.split(/\bkomma\b/);
  if (!s || d.length > 2) return { fout: 'Geen getal verstaan' };
  const h = geheel(d[0].trim());
  if (h === null) return { fout: 'Geen getal verstaan' };
  let waarde = h;
  if (d.length === 2) {
    const c = cijfers(d[1]);
    if (!d[1].trim() || c === null) return { fout: 'Getal na de komma niet verstaan' };
    waarde = Number(`${h}.${c}`);
  }
  waarde = teken * waarde || 0;
  if (waarde < 0 && !negatiefMag) return { fout: 'Een negatieve waarde kan hier niet' };
  if (eenheid === 'aantal' && !Number.isInteger(waarde)) return { fout: 'Een telling is een heel getal' };
  return { waarde };
}

const JA = ['ja', 'wel', 'een', '1'];
const NEE = ['nee', 'niet', 'nul', '0', 'neen'];
const woorden = (t) => kaal(t).replace(/[.,!?]/g, ' ').trim().replace(/\s+/g, ' ');

/** Een gesproken of getypte waarde voor deze meting: {waarde} of {fout}. */
export function parseWaarde(tekst, it) {
  if (!isBinair(it)) return parseGetal(tekst, it.eenheid, it.min !== null && it.min < 0);
  const w = woorden(tekst);
  if (JA.includes(w)) return { waarde: 'ja' };
  if (NEE.includes(w)) return { waarde: 'nee' };
  return { fout: 'Zeg ja of nee' };
}

const COMMANDO = {
  pauze: ['pauze', 'pauzeer', 'pauzeren', 'stop'],
  vorige: ['vorige', 'terug', 'ga terug'],
  overslaan: ['overslaan', 'sla over', 'oversla'],
  opnieuw: ['opnieuw', 'herhaal', 'nog een keer'],
  correctie: ['correctie', 'corrigeer', 'fout', 'niet goed'],
};
export function parseCommando(tekst) {
  const w = woorden(tekst);
  return Object.keys(COMMANDO).find((c) => COMMANDO[c].includes(w)) || null;
}

// ---------- Meetplan importeren ----------
const cel = (w) => (w === null || w === undefined ? '' : String(w).trim());
function celGetal(w) {
  if (typeof w === 'number') return w;
  const s = cel(w);
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : NaN;
}
function celDatum(w) {
  if (typeof w !== 'number') return cel(w);
  return new Date(Math.round((w - 25569) * 86400000)).toISOString().slice(0, 10); // Excel-dagnummer
}
export const sleutel = (it) =>
  [it.proef, it.ronde, it.tafel, it.herhaling, it.ras, it.monster ? 'M:' + it.monster : 'P:' + it.plant, it.type]
    .map((x) => String(x).replace(/[\\|]/g, '\\$&')).join('|');

const NIEUW = ['proef_id', 'meetronde_id', 'tafel', 'ras', 'meettype', 'eenheid'];
const OUD = ['proef', 'behandeling', 'plant', 'meting', 'eenheid'];

/** bladen -> {items, regs, audit, fouten, waarschuwingen, formaat}. Bij fouten mag het plan niet worden opgeslagen. */
export function importeer(bladen) {
  const uit = { items: [], regs: [], audit: [], fouten: [], waarschuwingen: [], formaat: null };
  let kop, blad;
  for (const b of bladen) {
    const k = (b.rijen[0] || []).map((x) => kaal(x).replace(/\s+/g, '_'));
    const f = NIEUW.every((c) => k.includes(c)) ? 'nieuw' : OUD.every((c) => k.includes(c)) ? 'prototype' : null;
    if (f) { kop = k; blad = b; uit.formaat = f; break; }
  }
  if (!blad) {
    const k = (bladen[0]?.rijen[0] || []).map((x) => kaal(x).replace(/\s+/g, '_'));
    uit.fouten.push({ rij: 1, tekst: `Kolommen niet herkend. Deze ontbreken: ${NIEUW.filter((c) => !k.includes(c)).join(', ')}` });
    return uit;
  }
  const dubbelKop = kop.find((k, i) => k && kop.indexOf(k) !== i);
  if (dubbelKop) uit.fouten.push({ rij: 1, tekst: `Kolom "${dubbelKop}" staat er twee keer in` });

  const gezien = new Map(), eenheidPerType = new Map();
  blad.rijen.slice(1).forEach((r, i) => {
    const rij = i + 2;
    if (r.every((x) => cel(x) === '')) return;
    const w = (n) => { const k = kop.indexOf(n); return k < 0 ? null : r[k]; };
    const fout = (tekst) => uit.fouten.push({ rij, tekst });
    const it = {
      proef: cel(w('proef_id')), ronde: cel(w('meetronde_id')), datum: celDatum(w('datum')), behandeling: cel(w('behandeling')),
      tafel: cel(w('tafel')), herhaling: cel(w('herhaling')) || '1', ras: cel(w('ras')), plant: cel(w('plant_id')), monster: cel(w('monster_id')),
      metingId: cel(w('meting_id')), type: cel(w('meettype')), eenheid: eenheidVan(w('eenheid')),
      min: celGetal(w('minimum')), max: celGetal(w('maximum')), vorige: celGetal(w('vorige_waarde')),
      volgorde: celGetal(w('volgorde')), verplicht: !NEE.includes(kaal(w('verplicht'))), rij,
    };
    if (uit.formaat === 'prototype') {
      it.proef = cel(w('proef'));
      it.ronde = '1';
      it.tafel = it.behandeling;
      it.min = celGetal(w('min'));
      it.max = celGetal(w('max'));
      const m = cel(w('meting')).split('|').map((x) => x.trim());
      const p = /^(.*\S)\s+-\s+(\S.*)$/.exec(cel(w('plant')));
      it.type = m.at(-1);
      it.ras = m.length > 1 ? m[0] : p ? p[1] : '';
      if (m.length > 1 && p && kaal(p[1]) !== kaal(m[0])) fout(`Ras verschilt tussen plant ("${p[1]}") en meting ("${m[0]}")`);
      const id = p ? p[2] : cel(w('plant'));
      if (/monster|droog/i.test(id + ' ' + it.type)) it.monster = id; else it.plant = id;
    }
    // Excel bewaart "vorige waarde" bij ja/nee als tekst; die is geen getal en wordt niet vergeleken.
    if (isBinair(it)) { it.min = it.max = it.vorige = null; }
    for (const [v, n] of [['proef', 'proef'], ['ronde', 'meetronde'], ['tafel', 'tafel'], ['ras', 'ras'], ['type', 'meettype'], ['eenheid', 'eenheid']]) {
      if (!it[v]) fout(`${hoofd(n)} ontbreekt`);
    }
    if (!it.plant && !it.monster) fout('Plant of monster ontbreekt');
    if (it.plant && it.monster) fout('Vul plant of monster in, niet allebei');
    for (const [v, n] of [['min', 'minimum'], ['max', 'maximum'], ['vorige', 'vorige waarde'], ['volgorde', 'volgorde']]) {
      if (Number.isNaN(it[v])) { fout(`${hoofd(n)} is geen getal`); it[v] = null; }
    }
    if (it.min !== null && it.max !== null && it.min > it.max) fout('Minimum is groter dan maximum');
    const tk = kaal(it.type);
    if (!eenheidPerType.has(tk)) eenheidPerType.set(tk, it.eenheid);
    else if (it.eenheid && eenheidPerType.get(tk) !== it.eenheid) fout(`${it.type} heeft verschillende eenheden (${eenheidPerType.get(tk)} en ${it.eenheid})`);
    it.volgorde ??= rij;
    it.key = sleutel(it);
    const k = kaal(it.key);
    if (gezien.has(k)) fout(`Dezelfde meting staat al op rij ${gezien.get(k)}`); else gezien.set(k, rij);
    uit.items.push(it);

    // Een eigen export terughalen, inclusief waarden en historie.
    const status = cel(w('status'));
    if (status && status !== 'open') {
      const ruw = w('waarde');
      const waarde = isBinair(it) ? cel(ruw) || null : celGetal(ruw);
      if (Number.isNaN(waarde) || (isBinair(it) && waarde && !['ja', 'nee'].includes(waarde))) fout('Gemeten waarde is niet leesbaar');
      if (!['gemeten', 'overgeslagen'].includes(status)) fout(`Onbekende status "${status}"`);
      if (status === 'gemeten' && waarde === null) fout('Status is gemeten, maar de waarde ontbreekt');
      uit.regs.push({ key: it.key, waarde, status, vlag: cel(w('kwaliteitsvlag')), tijd: cel(w('tijdstip')), transcript: cel(w('transcript')), bron: cel(w('invoer')) });
    }
    const hist = cel(w('correctiehistorie'));
    if (hist) {
      try { for (const a of JSON.parse(hist)) uit.audit.push({ ...a, key: it.key }); } catch { fout('Correctiehistorie is niet leesbaar'); }
    }
  });
  uit.audit.sort((x, y) => String(x.tijd).localeCompare(String(y.tijd), 'en')); // de export groepeert per meting
  if (!uit.items.length) uit.fouten.push({ rij: 2, tekst: 'Het meetplan heeft geen rijen' });
  const zonder = uit.items.filter((it) => !isBinair(it) && it.min === null && it.max === null).length;
  if (zonder) uit.waarschuwingen.push(`${zonder} metingen hebben geen minimum of maximum en krijgen dus geen grenscontrole`);
  if (uit.formaat === 'prototype') uit.waarschuwingen.push('Oud formaat herkend: ras en meettype zijn uit de tekst gehaald. Controleer de aantallen');
  return uit;
}

export function samenvatting(items) {
  const uniek = (f) => [...new Set(items.map(f))].sort(natuurlijk);
  const types = [...new Set([...items].sort((a, b) => a.volgorde - b.volgorde).map((i) => i.type))];
  return {
    totaal: items.length, tafels: uniek((i) => i.tafel), rassen: uniek((i) => i.ras), herhalingen: uniek((i) => i.herhaling), types,
    monsters: new Set(items.filter((i) => i.monster).map((i) => [i.proef, i.ronde, i.tafel, i.herhaling, i.ras, i.monster].join('|'))).size,
    perType: types.map((t) => ({ type: t, eenheid: items.find((i) => i.type === t).eenheid, aantal: items.filter((i) => i.type === t).length })),
  };
}

// ---------- Meetroute ----------
/** volgorde 'plant': alles per plant. volgorde 'type': een meettype bij alle planten. */
export function route(items, volgorde = 'plant', types = null) {
  const sorteer = [...items].sort((a, b) => a.volgorde - b.volgorde || a.rij - b.rij);
  const typeNr = new Map(), plantNr = new Map();
  const wie = (i) => [i.proef, i.ronde, i.tafel, i.herhaling, i.ras, i.monster ? 'M' : 'P', i.monster || i.plant].join('|');
  for (const i of sorteer) {
    if (!typeNr.has(i.type)) typeNr.set(i.type, typeNr.size);
    if (!plantNr.has(wie(i))) plantNr.set(wie(i), plantNr.size);
  }
  const opType = (a, b) => typeNr.get(a.type) - typeNr.get(b.type);
  const opPlek = (a, b) => natuurlijk(a.proef, b.proef) || natuurlijk(a.ronde, b.ronde) || natuurlijk(a.tafel, b.tafel)
    || natuurlijk(a.herhaling, b.herhaling) || natuurlijk(a.ras, b.ras) || plantNr.get(wie(a)) - plantNr.get(wie(b));
  return sorteer.filter((i) => !types || types.includes(i.type))
    .sort(volgorde === 'type' ? (a, b) => opType(a, b) || opPlek(a, b) : (a, b) => opPlek(a, b) || opType(a, b));
}

/** Eerstvolgende open meting na positie i, anders van voren af aan. -1 als alles klaar is. */
export function volgendeOpen(rt, regs, i = -1, ookOvergeslagen = false) {
  const open = (it) => { const r = regs.get(it.key); return !r || (ookOvergeslagen && r.status === 'overgeslagen'); };
  for (let k = i + 1; k < rt.length; k++) if (open(rt[k])) return k;
  for (let k = 0; k <= i && k < rt.length; k++) if (open(rt[k])) return k;
  return -1;
}

// ---------- Afwijkingscontrole ----------
const mediaan = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const toon = (w, it) => (w === null || w === undefined ? '' : isBinair(it) ? w : String(w).replace('.', ',') + (it.eenheid === 'aantal' ? '' : ' ' + it.eenheid));

/** Signalen, geen oordelen: de waarde zelf wordt nooit aangepast. */
export function controleer(waarde, it, items, regs, cfg = {}) {
  const { groepMin = 5, zGrens = 3.5, vorigeAfwijking = 0.5 } = cfg;
  if (isBinair(it)) return [];
  const uit = [];
  if (it.min !== null && waarde < it.min) uit.push({ code: 'onder_minimum', tekst: `lager dan de ondergrens van ${toon(it.min, it)}` });
  if (it.max !== null && waarde > it.max) uit.push({ code: 'boven_maximum', tekst: `hoger dan de bovengrens van ${toon(it.max, it)}` });
  if (it.vorige) {
    if (Math.abs(waarde - it.vorige) / Math.abs(it.vorige) > vorigeAfwijking) uit.push({ code: 'wijkt_af_van_vorige', tekst: `wijkt sterk af van de vorige ronde, toen ${toon(it.vorige, it)}` });
    else if (/lengte/i.test(it.type) && waarde < it.vorige * 0.95) uit.push({ code: 'krimp', tekst: `korter dan de vorige ronde, toen ${toon(it.vorige, it)}` });
  }
  const zelfde = (o) => o.key !== it.key && ['proef', 'ronde', 'behandeling', 'tafel', 'ras', 'type'].every((v) => o[v] === it[v]);
  const groep = items.filter(zelfde).map((o) => regs.get(o.key)).filter((r) => r?.status === 'gemeten').map((r) => r.waarde);
  if (groep.length >= groepMin) {
    const med = mediaan(groep);
    const mad = 1.4826 * mediaan(groep.map((g) => Math.abs(g - med)));
    const schaal = Math.max(mad, Math.abs(med) * 0.03); // voorkomt alarm bij bijna gelijke waarden
    if (schaal > 0 && Math.abs(waarde - med) / schaal > zGrens) {
      uit.push({ code: 'wijkt_af_van_groep', tekst: `wijkt af van de groep, met een midden van ${toon(Math.round(med * 100) / 100, it)}` });
    }
  }
  return uit;
}

// ---------- Teksten die de app uitspreekt ----------
const metWoord = (woord, s) => (kaal(s).startsWith(woord) ? s : `${woord} ${s}`);
const nummer = (s) => { const m = /(\d+)\s*$/.exec(s); return m ? String(+m[1]) : s; };
export function instructie(it, vorig = null, meerdereHerhalingen = false) {
  const anders = (...v) => !vorig || v.some((x) => vorig[x] !== it[x]);
  const deel = [];
  const plek = anders('tafel', 'herhaling', 'ras');
  if (plek) {
    deel.push(metWoord('tafel', it.tafel));
    if (meerdereHerhalingen) deel.push(metWoord('herhaling', it.herhaling));
    deel.push(it.ras);
  }
  if (it.monster) deel.push('gezamenlijk monster');
  else if (plek || anders('plant')) deel.push(`${/tulp/i.test(it.proef) ? 'tulp' : 'plant'} ${nummer(it.plant)}`);
  const e = SPREEK[it.eenheid] ?? it.eenheid;
  const meet = anders('type') || plek ? `. ${it.type}${isBinair(it) ? ', ja of nee' : e ? ' in ' + e : ''}` : '';
  return hoofd((deel.join(', ') + meet).replace(/^\. /, '')) + '.';
}
export const spreekWaarde = (w, it) => (isBinair(it) ? w : `${String(w).replace('-', 'min ').replace('.', ',')} ${SPREEK[it.eenheid] ?? it.eenheid}`.trim());

const voluit = (t) => t.replace(/(\d) (cm|mm|kg|mg|m|g|%)(?![\p{L}])/gu, (_, n, e) => `${n} ${SPREEK[e]}`);

// ---------- Toestanden tijdens het meten ----------
// stap() is een pure functie: (toestand, gebeurtenis, omgeving) -> {s, doe}.
// doe is een lijst opdrachten voor de app: zeg, luister, timer, bewaar, log.
// Volgorde per opdracht: eerst spreken, daarna pas luisteren en pas dan de correctietijd laten lopen.

export const BEGIN = { st: 'IDLE', i: -1, wacht: null, mis: 0 };

export function stap(s, g, o) {
  const it = o.route[s.i];
  const naar = (i, vorig = null) => {
    if (i < 0) return { s: { ...BEGIN, st: 'KLAAR' }, doe: [{ zeg: 'Alle metingen in deze route zijn klaar.' }] };
    return { s: { st: 'INSTRUCTING', i, wacht: null, mis: 0 }, doe: [{ zeg: instructie(o.route[i], vorig, o.meerdereHerhalingen) }] };
  };
  const log = (actie, extra = {}) => ({ log: { key: it.key, actie, ...extra } });
  const opnieuw = (doe = [], zin = 'Zeg de waarde opnieuw.') => ({ s: { ...s, st: 'INSTRUCTING', wacht: null, mis: 0 }, doe: [...doe, { zeg: zin }] });
  const bewaar = (wacht, bevestigd) => ({
    s: { ...s, st: 'SAVED', wacht },
    doe: [{ bewaar: { key: it.key, status: 'gemeten', ...wacht, vlag: wacht.signalen.map((x) => x.code).join(','), bevestigd } }],
  });
  const voorstel = (waarde, meta) => {
    const wacht = { waarde, transcript: '', confidence: null, bron: 'stem', ...meta, signalen: controleer(waarde, it, o.items, o.regs, o.cfg) };
    const nu = spreekWaarde(waarde, it);
    if (wacht.signalen.length) {
      return { s: { ...s, st: 'OUTLIER_CONFIRMATION', wacht, mis: 0 }, doe: [{ zeg: `${nu}. Let op: ${voluit(wacht.signalen[0].tekst)}. Klopt dit?` }] };
    }
    if (wacht.bron === 'scherm') return bewaar(wacht, false); // een bewuste tik heeft geen correctietijd nodig
    return { s: { ...s, st: 'READBACK_CORRECTION_WINDOW', wacht, mis: 0 }, doe: [{ zeg: hoofd(nu) + '.' }] };
  };
  const verwerp = (reden) => log('verworpen', { oud: null, nieuw: s.wacht.waarde, transcript: s.wacht.transcript, confidence: s.wacht.confidence, reden, signalen: s.wacht.signalen.map((x) => x.code).join(',') });
  const niets = { s, doe: [] };

  if (g.t === 'start') return naar(g.i);
  if (g.t === 'pauze') return ['IDLE', 'KLAAR', 'SAVED'].includes(s.st) ? niets : { s: { ...s, st: 'PAUSED', wacht: null }, doe: s.wacht ? [verwerp('pauze voor opslaan')] : [] };
  if (!it) return niets;
  if (g.t === 'hervat') return naar(s.i);

  if (g.t === 'opgeslagen') return s.st === 'SAVED' ? naar(volgendeOpen(o.route, o.regs, s.i, o.ookOvergeslagen), it) : niets;
  if (g.t === 'opslagfout') return { s: { ...s, st: 'ERROR' }, doe: [{ zeg: 'Let op, de waarde is niet opgeslagen.' }] };
  if (s.st === 'SAVED') return niets; // nooit een tweede actie tijdens het wegschrijven

  if (g.t === 'getypt') {
    const p = parseWaarde(g.tekst, it);
    if (p.fout) return { s, doe: [{ melding: p.fout }] };
    return voorstel(p.waarde, { transcript: g.tekst, bron: 'scherm' });
  }
  if (g.t === 'bevestig') return s.st === 'OUTLIER_CONFIRMATION' ? bewaar(s.wacht, true) : s.st === 'READBACK_CORRECTION_WINDOW' ? bewaar(s.wacht, false) : niets;
  if (g.t === 'tijdOm') return s.st === 'READBACK_CORRECTION_WINDOW' ? bewaar(s.wacht, false) : niets;
  if (g.t === 'correctie') return s.wacht ? opnieuw([verwerp('gecorrigeerd voor opslaan')]) : opnieuw();
  if (g.t === 'opnieuw') return naar(s.i);
  if (g.t === 'vorige') {
    const doe = s.wacht ? [verwerp('terug naar vorige')] : [];
    const r = s.i > 0 ? naar(s.i - 1) : naar(0);
    return { s: r.s, doe: [...doe, ...r.doe] };
  }
  if (g.t === 'overslaan') {
    // Een bestaande meting wordt door overslaan nooit gewist.
    if (o.regs.get(it.key)?.status === 'gemeten') return naar(volgendeOpen(o.route, o.regs, s.i, o.ookOvergeslagen), it);
    const doe = s.wacht ? [verwerp('overgeslagen')] : [];
    return { s: { ...s, st: 'SAVED', wacht: null }, doe: [...doe, { bewaar: { key: it.key, status: 'overgeslagen', waarde: null, transcript: '', confidence: null, bron: g.bron || 'scherm', vlag: '', bevestigd: false } }] };
  }
  if (g.t !== 'gehoord') return niets;

  // --- gesproken tekst, betekenis hangt af van de toestand ---
  const w = woorden(g.tekst), c = parseCommando(g.tekst), meta = { transcript: g.tekst, confidence: g.confidence ?? null, bron: 'stem' };
  if (s.st === 'PAUSED' || s.st === 'ERROR') return niets;
  if (c === 'pauze') return stap(s, { t: 'pauze' }, o);
  if (c === 'vorige' || c === 'overslaan') return stap(s, { t: c, bron: 'stem' }, o);

  if (s.st === 'OUTLIER_CONFIRMATION') {
    if (['ja', 'klopt', 'dat klopt', 'ja klopt', 'ja dat klopt', 'bevestig', 'akkoord'].includes(w)) return bewaar(s.wacht, true);
    if (c || NEE.slice(0, 1).includes(w) || w === 'klopt niet' || w === 'nee klopt niet') return opnieuw([verwerp('waarschuwing, daarna opnieuw gemeten')]);
    return { s, doe: [log('niet_verstaan', { transcript: g.tekst }), { zeg: `Klopt ${spreekWaarde(s.wacht.waarde, it)}? Zeg ja of nee.` }] };
  }
  if (s.st === 'READBACK_CORRECTION_WINDOW') {
    if (c) return opnieuw([verwerp('gecorrigeerd voor opslaan')]);
    if (isBinair(it)) {
      // "Nee" kan hier zowel een antwoord als een correctie zijn: nooit gokken, opnieuw vragen.
      if (w === s.wacht.waarde && w === 'ja') return niets;
      if (!parseWaarde(g.tekst, it).fout) return opnieuw([verwerp('onduidelijk: ja of nee in correctietijd')], `${it.type}: ja of nee?`);
      return { s, doe: [log('niet_verstaan', { transcript: g.tekst }), { luister: true }] };
    }
    const m = /^(?:nee|fout|correctie)\b[\s,.]*(.*)$/i.exec(String(g.tekst).trim());
    if (m) {
      const p = m[1] ? parseWaarde(m[1], it) : { fout: 'leeg' };
      if (p.fout) return opnieuw([verwerp('gecorrigeerd voor opslaan')]);
      const v = voorstel(p.waarde, meta);
      return { s: v.s, doe: [verwerp('gecorrigeerd voor opslaan'), ...v.doe] };
    }
    // Een ander getal in de correctietijd is vrijwel zeker een verbetering.
    const p = parseWaarde(g.tekst, it);
    if (!p.fout && p.waarde !== s.wacht.waarde) return opnieuw([verwerp('ander getal in correctietijd')]);
    return { s, doe: [log('niet_verstaan', { transcript: g.tekst }), { luister: true }] };
  }
  // INSTRUCTING / LISTENING_VALUE
  if (c) return naar(s.i);
  const p = parseWaarde(g.tekst, it);
  if (!p.fout) return voorstel(p.waarde, meta);
  const mis = s.mis + 1;
  const l = log('niet_verstaan', { transcript: g.tekst, confidence: g.confidence ?? null, reden: p.fout });
  if (mis >= 3) return { s: { ...s, st: 'PAUSED', mis: 0 }, doe: [l, { zeg: 'Ik versta het niet goed. Gebruik het scherm of tik op hervatten.' }] };
  return { s: { ...s, st: 'INSTRUCTING', mis }, doe: [l, { zeg: `${p.fout}. ${it.type}?` }] };
}

// ---------- Export ----------
const KOLOMMEN = ['proef_id', 'meetronde_id', 'datum', 'behandeling', 'tafel', 'herhaling', 'ras', 'plant_id', 'monster_id', 'meting_id', 'meettype', 'eenheid', 'minimum', 'maximum', 'vorige_waarde', 'volgorde', 'verplicht'];
const planRij = (i) => [i.proef, i.ronde, i.datum, i.behandeling, i.tafel, i.herhaling, i.ras, i.plant, i.monster, i.metingId, i.type, i.eenheid, i.min, i.max, i.vorige, i.volgorde, i.verplicht ? 'ja' : 'nee'];
export const planTabel = (items) => [KOLOMMEN, ...items.map(planRij)];
export function exportTabel(items, regs, audit) {
  const per = new Map();
  for (const { key, planId, id, ...a } of audit) { if (!per.has(key)) per.set(key, []); per.get(key).push(a); }
  return [[...KOLOMMEN, 'waarde', 'status', 'kwaliteitsvlag', 'tijdstip', 'invoer', 'transcript', 'correctiehistorie'],
    ...items.map((i) => {
      const r = regs.get(i.key), h = per.get(i.key);
      return [...planRij(i), r?.waarde ?? null, r?.status ?? 'open', r?.vlag || '', r?.tijd || '', r?.bron || '', r?.transcript || '', h ? JSON.stringify(h) : ''];
    })];
}
export function auditTabel(items, audit) {
  const m = new Map(items.map((i) => [i.key, i]));
  return [['tijdstip', 'tafel', 'ras', 'plant_of_monster', 'meettype', 'actie', 'oude_waarde', 'nieuwe_waarde', 'verstaan', 'zekerheid', 'signalen', 'reden'],
    ...audit.map((a) => { const i = m.get(a.key) || {}; return [a.tijd, i.tafel, i.ras, i.plant || i.monster, i.type, a.actie, a.oud ?? null, a.nieuw ?? null, a.transcript || '', a.confidence ?? null, a.signalen || '', a.reden || '']; })];
}

/** Kopie voor een volgende meetronde; gemeten getallen worden de vorige waarde. */
export function nieuweRonde(items, regs, ronde, datum = '') {
  return items.map((i) => {
    const r = regs.get(i.key);
    const n = { ...i, ronde, datum, vorige: !isBinair(i) && r?.status === 'gemeten' ? r.waarde : null };
    n.key = sleutel(n);
    return n;
  });
}

// ---------- Voorbeeld: de tulpenproef uit de specificatie ----------
export function tulpenproef({ telling = false } = {}) {
  const rijen = [KOLOMMEN];
  let n = 0;
  const voeg = (tafel, ras, plant, monster, type, eenheid, min, max) => {
    n++;
    rijen.push(['Tulpenproef', 'R1', '', `Behandeling ${tafel}`, `Tafel ${tafel}`, 1, ras, plant, monster, `M${String(n).padStart(4, '0')}`, type, eenheid, min, max, null, n, 'ja']);
  };
  const nr = (l, k) => l + String(k).padStart(2, '0');
  for (let t = 1; t <= 6; t++) for (const ras of ['Ras A', 'Ras B']) {
    for (let p = 1; p <= 10; p++) {
      voeg(t, ras, nr('L', p), null, 'Lengte', 'cm', 10, 80);
      voeg(t, ras, nr('L', p), null, 'Versgewicht', 'g', 5, 100);
    }
    if (telling) for (const k of ['Scheurblad', 'Stengelkiep']) voeg(t, ras, null, 'Groep van 40', k, 'aantal', 0, 40);
    else for (let p = 1; p <= 40; p++) for (const k of ['Scheurblad', 'Stengelkiep']) voeg(t, ras, nr('B', p), null, k, 'ja/nee', null, null);
    voeg(t, ras, null, 'D01', 'Drooggewicht', 'g', 1, 150);
  }
  return rijen;
}
