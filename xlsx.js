// Kleine XLSX- en CSV-lezer/schrijver zonder externe bibliotheken.
// Lezen geeft [{naam, rijen: [[cel, ...], ...]}]; een cel is string, number of null.

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

// ---------- ZIP ----------
const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function inflate(bytes) {
  const stroom = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stroom).arrayBuffer());
}

async function unzip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Dit is geen geldig .xlsx-bestand.');
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const uit = new Map();
  for (let i = 0; i < n; i++) {
    const methode = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const xl = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const lo = dv.getUint32(p + 42, true);
    const naam = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    uit.set(naam, async () => {
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const data = u8.subarray(start, start + csize);
      if (methode === 0) return data;
      if (methode === 8) return inflate(data);
      throw new Error('Onbekende compressie in het Excel-bestand.');
    });
    p += 46 + nl + xl + cl;
  }
  return uit;
}

function zip(bestanden) {
  const delen = [], centraal = [];
  let pos = 0;
  for (const [naam, tekst] of bestanden) {
    const nb = enc.encode(naam), data = enc.encode(tekst), crc = crc32(data);
    const kop = (centr) => {
      const b = new Uint8Array((centr ? 46 : 30) + nb.length), d = new DataView(b.buffer);
      let o = 0;
      const u16 = (v) => { d.setUint16(o, v, true); o += 2; };
      const u32 = (v) => { d.setUint32(o, v, true); o += 4; };
      u32(centr ? 0x02014b50 : 0x04034b50);
      if (centr) u16(20);
      u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); // 1-1-1980
      u32(crc); u32(data.length); u32(data.length); u16(nb.length); u16(0);
      if (centr) { u16(0); u16(0); u16(0); u32(0); u32(pos); }
      b.set(nb, o);
      return b;
    };
    centraal.push(kop(true));
    const k = kop(false);
    delen.push(k, data);
    pos += k.length + data.length;
  }
  const csize = centraal.reduce((s, b) => s + b.length, 0);
  const eind = new Uint8Array(22), d = new DataView(eind.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, bestanden.length, true);
  d.setUint16(10, bestanden.length, true);
  d.setUint32(12, csize, true);
  d.setUint32(16, pos, true);
  const alles = [...delen, ...centraal, eind];
  const uit = new Uint8Array(alles.reduce((s, b) => s + b.length, 0));
  let o = 0;
  for (const b of alles) { uit.set(b, o); o += b.length; }
  return uit;
}

// ---------- XML ----------
const ontsnap = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const herstel = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (_, c) => {
  if (c[0] === '#') return String.fromCodePoint(/^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1));
  return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[c.toLowerCase()];
});
const attr = (s, naam) => {
  const m = new RegExp(`(?:^|\\s)${naam}="([^"]*)"`).exec(s);
  return m ? herstel(m[1]) : null;
};
const tekstVan = (xml) => {
  // Fonetische hulptekst (rPh) hoort niet bij de celwaarde.
  const schoon = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  return [...schoon.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => herstel(m[1])).join('');
};
const kolomNr = (ref) => {
  let n = 0;
  for (const c of ref) { if (c < 'A' || c > 'Z') break; n = n * 26 + c.charCodeAt(0) - 64; }
  return n - 1;
};
const kolomNaam = (i) => (i >= 26 ? kolomNaam(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

// ---------- XLSX ----------
export async function leesXlsx(buf) {
  const z = await unzip(buf);
  const lees = async (n) => (z.has(n) ? dec.decode(await z.get(n)()) : '');
  const wb = await lees('xl/workbook.xml');
  if (!wb) throw new Error('Dit bestand bevat geen Excel-werkboek.');
  const rels = new Map([...(await lees('xl/_rels/workbook.xml.rels')).matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)]
    .map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
  const gedeeld = [...(await lees('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)]
    .map((m) => tekstVan(m[1]));
  const bladen = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    const doel = rels.get(attr(m[1], 'r:id')) || '';
    const xml = await lees(doel.startsWith('/') ? doel.slice(1) : 'xl/' + doel);
    const rijen = [];
    let volgende = 0;
    for (const r of xml.matchAll(/<(?:\w+:)?row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const nr = attr(r[1] || '', 'r');
      const ri = nr ? +nr - 1 : volgende;
      volgende = ri + 1;
      const rij = [];
      for (const c of (r[2] || '').matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = attr(c[1] || '', 'r');
        const ki = ref ? kolomNr(ref) : rij.length;
        const soort = attr(c[1] || '', 't');
        const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2] || '');
        let w = null;
        if (soort === 'inlineStr') w = tekstVan(c[2] || '');
        else if (v && soort === 's') w = gedeeld[+v[1]] ?? null;
        else if (v && (soort === 'str' || soort === 'e' || soort === 'd')) w = herstel(v[1]);
        else if (v && soort === 'b') w = v[1] === '1' ? 'ja' : 'nee';
        else if (v) w = Number(v[1]);
        while (rij.length < ki) rij.push(null);
        rij[ki] = w;
      }
      while (rijen.length < ri) rijen.push([]);
      rijen[ri] = rij;
    }
    bladen.push({ naam: attr(m[1], 'name'), rijen });
  }
  return bladen;
}

export function schrijfXlsx(bladen) {
  const kop = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const blad = ({ rijen }) => {
    const breed = (rijen[0] || []).map((_, k) =>
      Math.min(40, Math.max(9, ...rijen.slice(0, 60).map((r) => String(r[k] ?? '').length + 2))));
    return `${kop}<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + (breed.length ? `<cols>${breed.map((b, i) => `<col min="${i + 1}" max="${i + 1}" width="${b}" customWidth="1"/>`).join('')}</cols>` : '')
      + `<sheetData>${rijen.map((r, i) => `<row r="${i + 1}">${r.map((w, k) => {
        if (w === null || w === undefined || w === '') return '';
        const ref = `r="${kolomNaam(k)}${i + 1}"${i === 0 ? ' s="1"' : ''}`;
        return typeof w === 'number' && Number.isFinite(w)
          ? `<c ${ref}><v>${w}</v></c>`
          : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${ontsnap(w)}</t></is></c>`;
      }).join('')}</row>`).join('')}</sheetData></worksheet>`;
  };
  return zip([
    ['[Content_Types].xml', `${kop}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${bladen.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${kop}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${kop}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${bladen.map((b, i) => `<sheet name="${ontsnap(b.naam)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${kop}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${bladen.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${bladen.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${kop}<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
    ...bladen.map((b, i) => [`xl/worksheets/sheet${i + 1}.xml`, blad(b)]),
  ]);
}

// ---------- CSV (Nederlands: puntkomma en decimale komma) ----------
export function leesCsv(tekst) {
  tekst = tekst.replace(/^\uFEFF/, '');
  const kop = tekst.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].reduce((a, b) => (kop.split(b).length > kop.split(a).length ? b : a));
  const rijen = [];
  let rij = [], cel = '', q = false;
  const klaar = () => { rij.push(cel === '' ? null : cel); cel = ''; };
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (q) {
      if (c !== '"') cel += c;
      else if (tekst[i + 1] === '"') { cel += '"'; i++; } else q = false;
    } else if (c === '"' && cel === '') q = true;
    else if (c === sep) klaar();
    else if (c === '\n') { klaar(); rijen.push(rij); rij = []; }
    else if (c !== '\r') cel += c;
  }
  if (q) throw new Error('Het CSV-bestand is niet compleet: er mist een aanhalingsteken.');
  if (cel !== '' || rij.length) { klaar(); rijen.push(rij); }
  return [{ naam: 'csv', rijen }];
}

export function schrijfCsv(rijen) {
  return '\uFEFF' + rijen.map((r) => r.map((w) => {
    if (w === null || w === undefined) return '';
    const s = typeof w === 'number' ? String(w).replace('.', ',') : String(w);
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(';')).join('\r\n') + '\r\n';
}
