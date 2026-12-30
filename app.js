import * as K from './kern.js';
import * as O from './opslag.js';
import { leesXlsx, schrijfXlsx, leesCsv, schrijfCsv } from './xlsx.js';
import { stem } from './stem.js';

const $ = (s) => document.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const tijd = (iso) => (iso ? new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const komma = (w) => (typeof w === 'number' ? String(w).replace('.', ',') : w);
const wie = (i) => i.monster || i.plant;

let plan = null, regs = new Map(), audit = [], scherm = 'proeven';
let s = K.BEGIN, beurt = 0, klok = null, invoer = '', getoond = 0, voorstelImport = null, wakker = null;
let filter = { tafel: '', ras: '', type: '', status: '' };

const cfg = Object.assign({ venster: 3 }, JSON.parse(localStorage.getItem('kasmeet-cfg') || '{}'));
const bewaarCfg = () => localStorage.setItem('kasmeet-cfg', JSON.stringify(cfg));

function meld(t, ms = 3500) {
  const m = $('#melding');
  m.textContent = t;
  m.classList.add('aan');
  clearTimeout(meld.k);
  meld.k = setTimeout(() => m.classList.remove('aan'), ms);
}
function vraag(tekst, knop) {
  const d = $('#vraag');
  d.querySelector('p').textContent = tekst;
  d.querySelector('[value=ja]').textContent = knop;
  d.returnValue = 'nee';
  d.showModal();
  return new Promise((ok) => { d.onclose = () => ok(d.returnValue === 'ja'); });
}

// ---------- Meten ----------
const omgeving = () => ({
  items: plan.items, regs, cfg, ookOvergeslagen: !!plan.ookOvergeslagen,
  route: omgeving.route ??= K.route(plan.items, plan.volgorde, plan.types),
  meerdereHerhalingen: new Set(plan.items.map((i) => i.herhaling)).size > 1,
});
const nieuweRoute = () => { omgeving.route = null; };

async function gebeurt(g) {
  if (!plan) return;
  const mijn = ++beurt;
  clearTimeout(klok);
  stem.stop();
  const vorigeI = s.i;
  const r = K.stap(s, typeof g === 'string' ? { t: g } : g, omgeving());
  s = r.s;
  if (s.i !== vorigeI || s.st !== 'LISTENING_VALUE') invoer = '';
  if (s.i !== vorigeI) getoond = Date.now();
  if (scherm === 'meten') teken();

  let zin = null, luister = false;
  for (const d of r.doe) {
    if (d.zeg) zin = d.zeg;
    if (d.luister) luister = true;
    if (d.melding) meld(d.melding);
    if (d.log) {
      try { audit.push(await O.bewaarLog(plan.id, d.log)); } catch { meld('Let op: een logregel kon niet worden opgeslagen.'); }
    }
    if (d.bewaar) {
      try {
        const { reg, regel } = await O.bewaarMeting(plan.id, d.bewaar);
        regs.set(reg.key, reg);
        audit.push(regel);
        return gebeurt('opgeslagen');
      } catch (e) {
        console.error(e);
        return gebeurt('opslagfout');
      }
    }
  }
  if (mijn !== beurt) return;
  if (zin && stem.aan) await stem.zeg(zin);
  if (mijn !== beurt) return;
  if (s.st === 'INSTRUCTING') { s = { ...s, st: 'LISTENING_VALUE' }; if (scherm === 'meten') tekenStatus(); }
  if (zin || luister) wacht(mijn);
}

// Pas na het spreken: luisteren, en bij teruglezen de correctietijd laten lopen.
function wacht(mijn) {
  if (!['LISTENING_VALUE', 'READBACK_CORRECTION_WINDOW', 'OUTLIER_CONFIRMATION'].includes(s.st)) return;
  const venster = s.st === 'READBACK_CORRECTION_WINDOW';
  const start = (ms) => { clearTimeout(klok); klok = setTimeout(() => { if (mijn === beurt) gebeurt('tijdOm'); }, ms); };
  if (venster) start(cfg.venster * 1000 + 1500); // vangnet als de microfoon niet start
  if (!stem.aan) return;
  let bezig = false;
  stem.luister({
    begin: () => { if (mijn === beurt && venster && !bezig) start(cfg.venster * 1000); },
    // Iemand praat al op het moment dat de tijd bijna om is: wacht op de uitkomst.
    praat: () => { if (mijn === beurt && venster) { bezig = true; start(cfg.venster * 1000 + 4000); } },
    gehoord: (tekst, confidence) => { if (mijn === beurt) gebeurt({ t: 'gehoord', tekst, confidence }); },
    fout: (t) => { if (mijn === beurt) { meld(t, 6000); teken(); } },
  });
}

function stopMeten() {
  if (s.st !== 'IDLE' && s.st !== 'KLAAR' && s.st !== 'SAVED') gebeurt('pauze');
}
async function houdWakker() {
  try { wakker = await navigator.wakeLock?.request('screen'); } catch { /* niet elk toestel kan dit */ }
}
function start(i) {
  houdWakker();
  if (i === undefined) i = K.volgendeOpen(omgeving().route, regs, -1, plan.ookOvergeslagen);
  gebeurt({ t: 'start', i });
}

// ---------- Import en export ----------
async function lees(bestand, naam) {
  const buf = await bestand.arrayBuffer();
  const csv = /\.csv$/i.test(naam);
  let tekst;
  if (csv) { try { tekst = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { tekst = new TextDecoder('windows-1252').decode(buf); } }
  const uit = K.importeer(csv ? leesCsv(tekst) : await leesXlsx(buf));
  voorstelImport = { ...uit, naam: naam.replace(/\.(xlsx|csv)$/i, ''), bron: { naam, blob: new Blob([buf]) } };
  ga('import');
}
const maakPlan = (naam, items, bron = null) => ({
  id: crypto.randomUUID(), naam, items, bron, schema: K.SCHEMA, importdatum: new Date().toISOString(),
  volgorde: 'plant', types: null, ookOvergeslagen: false, laatsteExport: null,
});
function exportBestand(soort) {
  const d = new Date(), t = (n) => String(n).padStart(2, '0');
  const naam = `${plan.naam.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'kasmeet'}_${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}_${t(d.getHours())}${t(d.getMinutes())}.${soort}`;
  const tabel = K.exportTabel(plan.items, regs, audit);
  return soort === 'csv'
    ? new File([schrijfCsv(tabel)], naam, { type: 'text/csv' })
    : new File([schrijfXlsx([{ naam: 'Metingen', rijen: tabel }, { naam: 'Audit', rijen: K.auditTabel(plan.items, audit) }])], naam, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
async function exporteer(soort, delen) {
  const f = exportBestand(soort);
  if (delen) {
    try { await navigator.share({ files: [f], title: plan.naam }); } catch (e) { if (e.name !== 'AbortError') meld('Delen lukt niet. Gebruik downloaden.'); return; }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    meld(`${f.name} staat bij je downloads.`);
  }
  plan.laatsteExport = new Date().toISOString();
  await O.bewaarPlan(plan);
  teken();
}

// ---------- Schermen ----------
async function ga(v) {
  if (scherm === 'meten' && v !== 'meten') stopMeten();
  scherm = v;
  await teken();
  scrollTo(0, 0);
}
async function openPlan(p, naar = 'plan') {
  stopMeten();
  const d = await O.laad(p.id);
  plan = p; regs = d.regs; audit = d.audit; s = K.BEGIN; filter = { tafel: '', ras: '', type: '', status: '' };
  nieuweRoute();
  ga(naar);
}

const balk = (n, tot) => `<div class="balk"><i style="width:${tot ? (100 * n) / tot : 0}%"></i></div>`;
const tel = () => { let g = 0, o = 0; for (const r of regs.values()) r.status === 'gemeten' ? g++ : o++; return { g, o }; };

const schermen = {
  async proeven() {
    const ps = await O.plannen();
    const n = await Promise.all(ps.map((p) => O.aantalKlaar(p.id)));
    const vast = await navigator.storage?.persisted?.();
    return `<h1>Proeven</h1>
      <div class="rij"><button class="hoofd" data-a="kies">Meetplan importeren</button><button data-a="voorbeeld">Voorbeeld tulpenproef laden</button></div>
      ${ps.map((p, i) => `<div class="plan"><b>${h(p.naam)}</b><span class="klein">${n[i]} van ${p.items.length} gedaan. Geïmporteerd ${tijd(p.importdatum)}</span>${balk(n[i], p.items.length)}
        <div class="rij"><button class="hoofd" data-a="open" data-v="${p.id}">Openen</button><button data-a="weg" data-v="${p.id}">Verwijderen</button></div></div>`).join('') || '<p>Nog geen meetplan op dit apparaat. Importeer een .xlsx of .csv, of probeer het voorbeeld.</p>'}
      <h2>Opslag</h2><p class="klein">Metingen staan in de database van deze browser, op dit apparaat. ${vast ? 'De browser houdt ze vast.' : 'De browser kan ze opruimen als het apparaat vol raakt.'} Wie de browsergegevens wist, wist ook de metingen. Exporteer daarom na elke meetdag.</p>`;
  },
  import() {
    const v = voorstelImport, sv = K.samenvatting(v.items);
    return `<h1>${h(v.naam)}</h1>
      ${v.fouten.length ? `<div class="let"><b>Dit meetplan kan nog niet worden gebruikt: ${v.fouten.length} ${v.fouten.length === 1 ? 'fout' : 'fouten'}.</b><br>Verbeter het bestand en importeer opnieuw.</div>
        <table>${v.fouten.slice(0, 50).map((f) => `<tr><td>Rij ${f.rij}</td><td>${h(f.tekst)}</td></tr>`).join('')}</table>` : ''}
      ${v.waarschuwingen.map((w) => `<div class="let">${h(w)}.</div>`).join('')}
      ${overzicht(v.items, sv)}
      ${v.regs.length ? `<p>Dit bestand bevat ook ${v.regs.length} eerder vastgelegde metingen. Die komen mee.</p>` : ''}
      <div class="rij"><button class="hoofd" data-a="opslaan" ${v.fouten.length ? 'disabled' : ''}>Meetplan opslaan</button><button data-a="thuis">Annuleren</button></div>`;
  },
  plan() {
    const { g, o } = tel(), sv = K.samenvatting(plan.items);
    return `<h1>${h(plan.naam)}</h1><p>${g} gemeten, ${o} overgeslagen, ${plan.items.length - g - o} open.</p>${balk(g + o, plan.items.length)}
      <button class="hoofd breed" data-a="meet">${g + o ? 'Verder meten' : 'Beginnen met meten'}</button>
      <h2>Volgorde</h2>
      <label class="keuze"><input type="radio" name="volgorde" data-c="volgorde" value="plant" ${plan.volgorde === 'plant' ? 'checked' : ''}>Alles per plant</label>
      <label class="keuze"><input type="radio" name="volgorde" data-c="volgorde" value="type" ${plan.volgorde === 'type' ? 'checked' : ''}>Eén meting bij alle planten</label>
      <h2>Nu meten</h2><p class="klein">Zet drooggewicht uit tot de monsters droog zijn. Het blijft open in dezelfde meetronde.</p>
      ${sv.types.map((t) => `<label class="keuze"><input type="checkbox" data-c="type" value="${h(t)}" ${!plan.types || plan.types.includes(t) ? 'checked' : ''}>${h(t)}</label>`).join('')}
      <label class="keuze"><input type="checkbox" data-c="over" ${plan.ookOvergeslagen ? 'checked' : ''}>Ook overgeslagen metingen opnieuw langslopen</label>
      <h2>Spraak</h2><p class="klein">${h(stem.uitleg)}</p>
      ${stem.kan ? `<label class="keuze"><input type="checkbox" data-c="stem" ${stem.aan ? 'checked' : ''}>Spraak gebruiken</label>
      <label class="keuze">Correctietijd <select data-c="venster">${[2, 3, 4, 5, 7].map((x) => `<option ${x === cfg.venster ? 'selected' : ''} value="${x}">${x} seconden</option>`).join('')}</select></label>` : ''}
      <h2>Inhoud</h2>${overzicht(plan.items, sv)}
      <h2>Volgende meetronde</h2><p class="klein">Maakt een nieuw meetplan met dezelfde planten. De getallen van nu worden de vorige waarde.</p><button data-a="ronde">Nieuwe ronde maken</button>`;
  },
  meten() {
    const it = omgeving().route[s.i];
    if (s.st === 'KLAAR' || (s.st === 'IDLE' && !it)) {
      const { g, o } = tel();
      const klaar = K.volgendeOpen(omgeving().route, regs, -1, plan.ookOvergeslagen) < 0;
      return `<h1>${klaar ? 'Alles in deze route is klaar' : 'Klaar om te meten'}</h1><p>${g} gemeten, ${o} overgeslagen, ${plan.items.length - g - o} open in het hele meetplan.</p>
        <div class="rij">${klaar ? '<button class="hoofd" data-a="tab" data-v="resultaten">Naar resultaten</button>' : '<button class="hoofd" data-a="meet">Meten</button>'}<button data-a="tab" data-v="plan">Meetplan</button></div>`;
    }
    const rt = omgeving().route, n = rt.filter((i) => regs.has(i.key)).length, r = regs.get(it.key);
    const kop = `<div class="klein">${n} van ${rt.length} gedaan in deze route</div>${balk(n, rt.length)}
      <div class="plek">${h(it.tafel)}, ${h(it.ras)}${omgeving().meerdereHerhalingen ? `, herhaling ${h(it.herhaling)}` : ''}</div><div class="wat">${h(wie(it))}: ${h(it.type)}</div>`;
    if (s.st === 'PAUSED') return `${kop}<p class="status">Pauze. Alles tot hier is opgeslagen.</p><button class="hoofd breed" data-a="stap" data-v="hervat">Hervatten</button>`;
    if (s.st === 'ERROR') return `${kop}<div class="let"><b>De laatste waarde is niet opgeslagen.</b> Maak ruimte vrij op het toestel en meet deze opnieuw. Eerdere metingen staan nog in de database.</div><button class="hoofd breed" data-a="stap" data-v="hervat">Opnieuw meten</button>`;
    if (s.st === 'OUTLIER_CONFIRMATION') {
      return `${kop}<div class="afwijking"><div class="waarde">${h(K.toon(s.wacht.waarde, it))}</div><p><b>Opvallende waarde.</b></p><ul>${s.wacht.signalen.map((x) => `<li>${h(x.tekst)}</li>`).join('')}</ul>
        <p class="klein">Dit is een signaal, geen bewezen fout.</p><button class="hoofd breed" data-a="stap" data-v="bevestig">Klopt, opslaan</button><button class="breed" data-a="stap" data-v="correctie">Opnieuw meten</button></div><p class="status"></p>`;
    }
    const venster = s.st === 'READBACK_CORRECTION_WINDOW';
    const wacht = s.wacht ? K.toon(s.wacht.waarde, it) : '';
    return `${kop}${r ? `<p class="klein">Staat er al: ${r.status === 'gemeten' ? h(K.toon(r.waarde, it)) : 'overgeslagen'}. Een nieuwe waarde vervangt die; de oude blijft in het log.</p>` : ''}
      ${K.isBinair(it) && !venster ? '' : `<div class="waarde"><span id="invoer">${h(wacht || invoer)}</span><small>${wacht ? '' : h(it.eenheid)}</small></div>`}
      <p class="status"></p>
      ${venster ? '<button class="gevaar breed" data-a="stap" data-v="correctie">Fout, opnieuw</button><button class="hoofd breed" data-a="stap" data-v="bevestig">Klopt, verder</button>'
        : K.isBinair(it) ? '<div class="janee"><button data-a="waarde" data-v="ja">Ja</button><button data-a="waarde" data-v="nee">Nee</button></div>'
          : `<div class="toetsen">${['7', '8', '9', '4', '5', '6', '1', '2', '3', it.min !== null && it.min < 0 ? '-' : 'wis', '0', ','].map((t) => `<button data-a="toets" data-v="${t}">${t === 'wis' ? 'Wis' : t}</button>`).join('')}</div><button class="hoofd breed" data-a="waarde">Opslaan en verder</button>`}
      <div class="bediening"><button data-a="stap" data-v="vorige">Vorige</button><button data-a="stap" data-v="pauze">Pauze</button><button data-a="stap" data-v="overslaan">Overslaan</button></div>`;
  },
  resultaten() {
    const sv = K.samenvatting(plan.items), { g, o } = tel();
    const st = (i) => regs.get(i.key)?.status || 'open';
    const lijst = plan.items.filter((i) => (!filter.tafel || i.tafel === filter.tafel) && (!filter.ras || i.ras === filter.ras) && (!filter.type || i.type === filter.type)
      && (!filter.status || (filter.status === 'signaal' ? regs.get(i.key)?.vlag : st(i) === filter.status)));
    const kies = (n, naam, ops) => `<select data-c="filter" data-n="${n}" aria-label="${naam}"><option value="">${naam}: alle</option>${ops.map((x) => { const [w, t] = [].concat(x); return `<option value="${h(w)}" ${filter[n] === w ? 'selected' : ''}>${h(t ?? w)}</option>`; }).join('')}</select>`;
    const kan = (() => { try { return navigator.canShare?.({ files: [new File([''], 'x.csv', { type: 'text/csv' })] }); } catch { return false; } })();
    const log = [...audit].slice(-200).reverse(), m = new Map(plan.items.map((i) => [i.key, i]));
    return `<h1>Resultaten</h1><p>${g} gemeten, ${o} overgeslagen, ${plan.items.length - g - o} open. ${plan.laatsteExport ? `Laatst geëxporteerd ${tijd(plan.laatsteExport)}.` : 'Nog niet geëxporteerd.'}</p>
      <div class="rij"><button class="hoofd" data-a="export" data-v="xlsx">Excel downloaden</button><button data-a="export" data-v="csv">CSV downloaden</button>${kan ? '<button data-a="deel">CSV delen</button>' : ''}</div>
      <h2>Metingen</h2><div class="rij">${kies('tafel', 'Tafel', sv.tafels)}${kies('ras', 'Ras', sv.rassen)}${kies('type', 'Meting', sv.types)}${kies('status', 'Status', ['open', 'gemeten', 'overgeslagen', ['signaal', 'met signaal']])}</div>
      <p class="klein">${lijst.length} regels${lijst.length > 300 ? ', de eerste 300 staan hieronder' : ''}. Tik op een regel om die te meten of te verbeteren.</p>
      <div class="scroll"><table><tr><th>Tafel</th><th>Ras</th><th>Plant</th><th>Meting</th><th>Waarde</th><th>Tijd</th></tr>${lijst.slice(0, 300).map((i) => { const r = regs.get(i.key); return `<tr data-a="hier" data-v="${h(i.key)}"><td>${h(i.tafel)}</td><td>${h(i.ras)}</td><td>${h(wie(i))}</td><td>${h(i.type)}</td><td>${r ? (r.status === 'gemeten' ? `<b>${h(K.toon(r.waarde, i))}</b>${r.vlag ? ' (signaal)' : ''}` : 'overgeslagen') : ''}</td><td>${tijd(r?.tijd)}</td></tr>`; }).join('')}</table></div>
      <h2>Log</h2><p class="klein">${audit.length} regels${audit.length > 200 ? ', de laatste 200 staan hieronder. De export bevat ze allemaal' : ''}.</p>
      <div class="scroll"><table><tr><th>Tijd</th><th>Meting</th><th>Actie</th><th>Oud</th><th>Nieuw</th><th>Verstaan</th><th>Reden</th></tr>${log.map((a) => { const i = m.get(a.key); return `<tr><td>${tijd(a.tijd)}</td><td>${i ? h(`${i.tafel}, ${i.ras}, ${wie(i)}, ${i.type}`) : ''}</td><td>${h(String(a.actie).replace('_', ' '))}</td><td>${h(komma(a.oud))}</td><td>${h(komma(a.nieuw))}</td><td>${h(a.transcript)}</td><td>${h(a.reden)}</td></tr>`; }).join('')}</table></div>`;
  },
};
const overzicht = (items, sv) => `<p>${sv.totaal} registraties, ${sv.tafels.length} tafels, ${sv.rassen.length} rassen (${h(sv.rassen.join(', '))}), ${sv.monsters} gezamenlijke monsters of groepen.</p>
  <table><tr><th>Meting</th><th>Eenheid</th><th>Aantal</th><th>Per ras per tafel</th></tr>${sv.perType.map((t) => {
    const groep = new Map();
    for (const i of items) if (i.type === t.type) { const k = [i.proef, i.ronde, i.tafel, i.herhaling, i.ras].join('|'); groep.set(k, (groep.get(k) || 0) + 1); }
    const n = [...new Set(groep.values())].sort((a, b) => a - b);
    return `<tr><td>${h(t.type)}</td><td>${h(t.eenheid)}</td><td>${t.aantal}</td><td>${n.length > 1 ? `${n[0]} tot ${n.at(-1)}, ongelijk` : n[0] ?? ''}</td></tr>`;
  }).join('')}</table>`;

async function teken() {
  const v = scherm;
  const html = await schermen[v]();
  if (v !== scherm) return;
  $('#scherm').innerHTML = html;
  const inPlan = plan && !['proeven', 'import'].includes(scherm);
  $('#tabs').hidden = !inPlan;
  $('#plannaam').textContent = inPlan ? plan.naam : '';
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('nu', b.dataset.v === scherm);
  if (scherm === 'meten') tekenStatus();
}
function tekenStatus() {
  const e = $('.status');
  if (!e || ['PAUSED', 'ERROR'].includes(s.st)) return;
  const luistert = stem.aan && s.st !== 'INSTRUCTING' && s.st !== 'SAVED';
  e.classList.toggle('luistert', luistert);
  e.textContent = s.st === 'SAVED' ? 'Opslaan' : !stem.aan ? '' : s.st === 'INSTRUCTING' ? 'Spreekt'
    : s.st === 'READBACK_CORRECTION_WINDOW' ? 'Zeg "correctie" als het niet klopt' : s.st === 'OUTLIER_CONFIRMATION' ? 'Zeg ja of nee' : 'Luistert';
}

// ---------- Bediening ----------
const acties = {
  thuis: () => { stopMeten(); ga('proeven'); },
  tab: (v) => ga(v),
  kies: () => { $('#bestand').value = ''; $('#bestand').click(); },
  voorbeeld: () => {
    voorstelImport = { ...K.importeer([{ naam: 'Meetplan', rijen: K.tulpenproef() }]), naam: 'Voorbeeld tulpenproef', bron: null };
    ga('import');
  },
  opslaan: async () => {
    const v = voorstelImport;
    if (!v || v.fouten.length) return;
    voorstelImport = null; // voorkomt een dubbel plan bij twee tikken
    const p = maakPlan(v.naam, v.items, v.bron);
    await O.bewaarPlan(p, v.regs, v.audit);
    navigator.storage?.persist?.();
    openPlan(p);
  },
  open: async (id) => openPlan((await O.plannen()).find((p) => p.id === id)),
  weg: async (id) => {
    const p = (await O.plannen()).find((x) => x.id === id), n = await O.aantalKlaar(id);
    const ok = await vraag(`"${p.naam}" met ${n} vastgelegde metingen en het log verwijderen? Dit kan niet ongedaan worden gemaakt.${n && !p.laatsteExport ? ' Er is nog geen export gemaakt.' : ''}`, 'Verwijderen');
    if (!ok) return;
    await O.verwijderPlan(id);
    if (plan?.id === id) { plan = null; s = K.BEGIN; }
    teken();
  },
  ronde: async () => {
    const nr = /^(.*?)(\d+)$/.exec(plan.items[0].ronde), ronde = nr ? nr[1] + (+nr[2] + 1) : plan.items[0].ronde + '-2';
    if (new Set(plan.items.map((i) => i.ronde)).size > 1) return meld('Dit meetplan bevat al meer dan één meetronde. Maak de volgende ronde in Excel.');
    const p = maakPlan(`${plan.naam.replace(/ ronde \S+$/, '')} ronde ${ronde}`, K.nieuweRonde(plan.items, regs, ronde));
    p.volgorde = plan.volgorde;
    await O.bewaarPlan(p);
    await openPlan(p);
    meld(`Ronde ${ronde} is gemaakt.`);
  },
  meet: async () => { await ga('meten'); s.st === 'PAUSED' ? gebeurt('hervat') : start(); },
  hier: async (key) => {
    let i = omgeving().route.findIndex((x) => x.key === key);
    if (i < 0) { plan.types = null; nieuweRoute(); await O.bewaarPlan(plan); i = omgeving().route.findIndex((x) => x.key === key); }
    await ga('meten');
    start(i);
  },
  stap: (v) => gebeurt(v),
  toets: (v) => {
    invoer = v === 'wis' ? '' : (invoer + v).slice(0, 9);
    if (stem.aan) { beurt++; clearTimeout(klok); stem.stop(); } // tijdens typen niet ook nog luisteren
    if (s.st === 'INSTRUCTING') s = { ...s, st: 'LISTENING_VALUE' };
    const e = $('#invoer');
    if (e) e.textContent = invoer;
  },
  waarde: (v) => {
    if (v && Date.now() - getoond < 400) return; // een dubbele tik mag niet de volgende plant invullen
    const tekst = v || invoer;
    if (!tekst) return meld('Typ eerst een waarde.');
    gebeurt({ t: 'getypt', tekst });
  },
  export: (v) => exporteer(v, false),
  deel: () => exporteer('csv', true),
  'vraag-ja': () => $('#vraag').close('ja'),
  'vraag-nee': () => $('#vraag').close('nee'),
};
const fout = (e) => { console.error(e); meld(e.message || 'Er ging iets mis.', 6000); };
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  try { await acties[b.dataset.a](b.dataset.v); } catch (x) { fout(x); }
});
document.addEventListener('change', async (e) => {
  const c = e.target.dataset.c;
  if (!c) return;
  const w = e.target.value, aan = e.target.checked;
  if (c === 'filter') { filter[e.target.dataset.n] = w; return teken(); }
  if (c === 'venster') { cfg.venster = +w; return bewaarCfg(); }
  if (c === 'stem') { stem.aan = aan; cfg.stem = aan; bewaarCfg(); return teken(); }
  const nu = omgeving().route[s.i]?.key;
  if (c === 'volgorde') plan.volgorde = w;
  if (c === 'over') plan.ookOvergeslagen = aan;
  if (c === 'type') {
    const t = [...document.querySelectorAll('[data-c=type]')].filter((x) => x.checked).map((x) => x.value);
    if (!t.length) { e.target.checked = true; return meld('Kies minstens één meting.'); }
    plan.types = t.length === document.querySelectorAll('[data-c=type]').length ? null : t;
  }
  nieuweRoute();
  // De huidige plek blijft staan als die ook in de nieuwe volgorde zit.
  const i = omgeving().route.findIndex((x) => x.key === nu);
  s = i < 0 ? K.BEGIN : { ...s, i };
  try { await O.bewaarPlan(plan); } catch (x) { fout(x); }
});
$('#bestand').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (f) try { await lees(f, f.name); } catch (x) { fout(x); }
});
document.addEventListener('keydown', (e) => {
  if (scherm !== 'meten' || !plan || $('#vraag').open || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const it = omgeving().route[s.i];
  if (!it || !['INSTRUCTING', 'LISTENING_VALUE'].includes(s.st) || K.isBinair(it)) return;
  if (/^[0-9,.-]$/.test(e.key)) { e.preventDefault(); acties.toets(e.key === '.' ? ',' : e.key); }
  else if (e.key === 'Backspace') { invoer = invoer.slice(0, -1); $('#invoer').textContent = invoer; }
  else if (e.key === 'Enter' && invoer) { e.preventDefault(); acties.waarde(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (scherm === 'meten') stopMeten(); } else if (scherm === 'meten') houdWakker();
});

stem.aan = stem.kan && !!cfg.stem;
try {
  await O.open();
  await teken();
} catch (e) {
  console.error(e);
  $('#scherm').innerHTML = '<h1>Opslag werkt niet</h1><p>KasMeet kan op dit apparaat geen database openen. Gebruik Chrome, en geen incognitovenster.</p>';
}
navigator.serviceWorker?.register('sw.js').catch((e) => console.warn('Offline gebruik niet beschikbaar', e));
