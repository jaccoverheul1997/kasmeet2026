// Spraaklaag: spreken en luisteren. De rest van de app kent alleen zeg(), luister() en stop(),
// zodat een andere spraakherkenner later kan worden ingewisseld.

const Herkenner = () => window.SpeechRecognition || window.webkitSpeechRecognition;

export const stem = {
  kan: !!Herkenner() && 'speechSynthesis' in window,
  aan: false,
  lokaal: false,
  uitleg: '',
  zeg, luister, stop,
};

let beurt = 0, actief = null, spreekt = null;

function stop() {
  beurt++;
  if (actief) { try { actief.abort(); } catch { /* was al gestopt */ } actief = null; }
  if (spreekt) { speechSynthesis.cancel(); spreekt(); spreekt = null; }
}

function zeg(tekst) {
  return new Promise((ja) => {
    const u = new SpeechSynthesisUtterance(tekst);
    u.lang = 'nl-NL';
    u.voice = speechSynthesis.getVoices().find((v) => /^nl[-_]NL/i.test(v.lang)) || speechSynthesis.getVoices().find((v) => /^nl/i.test(v.lang)) || null;
    // Sommige toestellen melden het einde niet: ga dan na een ruime tijd toch door.
    const k = setTimeout(af, 3000 + tekst.length * 120);
    function af() { clearTimeout(k); if (spreekt === af) spreekt = null; ja(); }
    spreekt = af;
    u.onend = u.onerror = af;
    speechSynthesis.speak(u);
  });
}

/** Luistert tot stop(). De browser stopt zelf na stilte; dan begint het luisteren opnieuw. */
function luister({ begin, praat, gehoord, fout }) {
  const mijn = beurt;
  let snel = 0;
  const start = () => {
    if (mijn !== beurt) return;
    const r = new (Herkenner())();
    actief = r;
    r.lang = 'nl-NL';
    r.continuous = false;
    r.interimResults = false;
    if (stem.lokaal) r.processLocally = true;
    const t0 = Date.now();
    let klaar = false;
    r.onstart = () => { if (mijn === beurt) begin(); };
    r.onspeechstart = () => { if (mijn === beurt) praat(); };
    r.onresult = (e) => {
      const x = e.results[e.results.length - 1];
      if (mijn !== beurt || klaar || !x.isFinal) return;
      klaar = true;
      gehoord(x[0].transcript, x[0].confidence || null);
    };
    r.onerror = (e) => {
      if (mijn !== beurt || ['no-speech', 'aborted'].includes(e.error)) return;
      klaar = true;
      uit(e.error);
    };
    r.onend = () => {
      if (mijn !== beurt || klaar) return;
      snel = Date.now() - t0 < 500 ? snel + 1 : 0;
      if (snel >= 5) return uit('herhaald');
      setTimeout(start, 200);
    };
    try { r.start(); } catch { uit('start'); }
  };
  const uit = (soort) => {
    stem.aan = false;
    fout({
      'not-allowed': 'De microfoon is niet toegestaan. Je kunt verder met het scherm.',
      'service-not-allowed': 'Spraakherkenning is niet toegestaan. Je kunt verder met het scherm.',
      'audio-capture': 'Geen microfoon gevonden. Je kunt verder met het scherm.',
      network: 'Spraakherkenning heeft internet nodig. Je kunt verder met het scherm.',
      'language-not-supported': 'Nederlandse spraakherkenning ontbreekt. Je kunt verder met het scherm.',
    }[soort] || 'Spraakherkenning is gestopt. Je kunt verder met het scherm.');
  };
  start();
}

async function bepaal() {
  if (!stem.kan) return 'Deze browser kan geen spraak herkennen. Gebruik Chrome, of meet met het scherm.';
  let staat = null;
  try { staat = await Herkenner().available?.({ langs: ['nl-NL'], processLocally: true }); } catch { /* onbekend */ }
  stem.lokaal = staat === 'available';
  return stem.lokaal
    ? 'Nederlandse spraakherkenning op dit apparaat is beschikbaar en wordt gebruikt.'
    : 'Offline herkenning is hier niet beschikbaar. De browser stuurt het geluid naar zijn eigen spraakdienst en heeft daarvoor meestal internet nodig. Zonder internet meet je met het scherm.';
}
stem.uitleg = await Promise.race([bepaal(), new Promise((r) => setTimeout(r, 1500, 'Het is niet bekend of spraak hier zonder internet werkt.'))]);
