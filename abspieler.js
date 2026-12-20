// Bühne frei: Musik abspielen mit Regler für die Originalstimme.
// Zwei Spuren laufen gleichzeitig: Original und „ohne Stimme“. Der Regler blendet zwischen beiden.
// Fehlt die Spur ohne Stimme, wird sie aus dem Original errechnet (Mitte herausrechnen).

let ctx;
export function tonKontext() {
  if (!ctx) {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "playback" });
  }
  return ctx;
}
export async function tonEntsperren() {
  const c = tonKontext();
  if (c.state !== "running") await c.resume();
  // kurzer stiller Ton, damit iOS den Ausgang wirklich freigibt
  const b = c.createBuffer(1, 1, c.sampleRate);
  const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start();
}

async function dekodieren(blob) {
  const c = tonKontext();
  const daten = await blob.arrayBuffer();
  return await new Promise((ok, fehler) => c.decodeAudioData(daten, ok, fehler));
}

export class Abspieler {
  constructor() { this.stimme = 1; this.laeuft = false; this.versatz = 0; this.ende = null; }

  /** musik: Blob, ohne: Blob oder null. Ohne Musik läuft nur die Uhr. */
  async laden(musik, ohne) {
    this.original = musik ? await dekodieren(musik) : null;
    this.ohneSpur = ohne ? await dekodieren(ohne) : null;
    this.kannStimme = !!this.ohneSpur || (this.original?.numberOfChannels ?? 0) >= 2;
    this.dauer = this.original?.duration ?? null;
  }

  get zeit() {
    const c = tonKontext();
    if (!this.laeuft) return this.versatz;
    const latenz = Math.min(0.3, (c.outputLatency || 0) + (c.baseLatency || 0));
    return c.currentTime - this.startZeit + this.versatz - latenz;
  }

  abspielen() {
    if (this.laeuft) return;
    const c = tonKontext();
    if (c.state !== "running") c.resume();
    const ab = Math.max(0, this.versatz);
    const wann = c.currentTime + 0.1;
    this.quellen = [];
    this.gOrig = c.createGain(); this.gOhne = c.createGain();
    this.gOrig.connect(c.destination); this.gOhne.connect(c.destination);
    if (this.original) {
      const q = c.createBufferSource(); q.buffer = this.original;
      q.connect(this.gOrig);
      if (this.ohneSpur) {
        const q2 = c.createBufferSource(); q2.buffer = this.ohneSpur;
        q2.connect(this.gOhne); q2.start(wann, ab); this.quellen.push(q2);
      } else if (this.original.numberOfChannels >= 2) {
        this.mitteEntfernen(q, this.gOhne);
      }
      q.onended = () => { if (this.laeuft && this.zeit >= (this.dauer ?? 0) - 0.5) this.ende?.(); };
      q.start(wann, ab); this.quellen.push(q);
    }
    this.startZeit = wann;
    this.laeuft = true;
    this.setzeStimme(this.stimme);
  }

  // Seite (L−R) plus tiefe Mitte (Bass, Bassdrum), ohne die Gesangsmitte
  mitteEntfernen(quelle, ziel) {
    const c = tonKontext();
    const teiler = c.createChannelSplitter(2);
    const l = c.createGain(); l.gain.value = 0.7;
    const r = c.createGain(); r.gain.value = -0.7;
    const ml = c.createGain(); ml.gain.value = 0.5;
    const mr = c.createGain(); mr.gain.value = 0.5;
    const tief = c.createBiquadFilter(); tief.type = "lowpass"; tief.frequency.value = 160;
    const summe = c.createGain();
    const misch = c.createChannelMerger(2);
    quelle.connect(teiler);
    teiler.connect(l, 0); teiler.connect(r, 1); teiler.connect(ml, 0); teiler.connect(mr, 1);
    l.connect(summe); r.connect(summe); ml.connect(tief); mr.connect(tief); tief.connect(summe);
    summe.connect(misch, 0, 0); summe.connect(misch, 0, 1);
    misch.connect(ziel);
  }

  pausieren() {
    if (!this.laeuft) return;
    this.versatz = this.zeit;
    this.anhalten();
  }

  anhalten() {
    this.laeuft = false;
    for (const q of this.quellen ?? []) { q.onended = null; try { q.stop(); } catch {} }
    this.quellen = [];
    this.gOrig?.disconnect(); this.gOhne?.disconnect();
  }

  stoppen() { this.anhalten(); this.versatz = 0; }

  setzeStimme(v) {
    this.stimme = v;
    if (!this.gOrig) return;
    const c = tonKontext();
    // gleiche Lautstärke beim Überblenden
    const a = this.kannStimme ? v : 1;
    this.gOrig.gain.setTargetAtTime(Math.sin(a * Math.PI / 2), c.currentTime, 0.03);
    this.gOhne.gain.setTargetAtTime(this.kannStimme ? Math.cos(a * Math.PI / 2) : 0, c.currentTime, 0.03);
  }
}
