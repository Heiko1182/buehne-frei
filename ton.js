// Bühne frei: Tonerkennung im Browser (YIN, gleiche Werte wie in der iPad-App)
export const TONNAMEN = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "H"];
export function tonname(midi) {
  const n = Math.round(midi);
  return TONNAMEN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
}

/** YIN-Grundtonerkennung, Bereich ca. 70–1000 Hz. */
export function yin(x, rate, schwelle = 0.15) {
  const tauMin = Math.floor(rate / 1000);
  const tauMax = Math.min(Math.floor(rate / 70), Math.floor(x.length / 2));
  const w = x.length - tauMax;
  if (w <= 0 || tauMax <= tauMin + 2) return null;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = 0; j < w; j++) { const diff = x[j] - x[j + tau]; s += diff * diff; }
    d[tau] = s;
  }
  const dn = new Float32Array(tauMax + 1).fill(1);
  let lauf = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    lauf += d[tau];
    dn[tau] = lauf > 0 ? d[tau] * tau / lauf : 1;
  }
  let tau = tauMin, gefunden = -1;
  while (tau < tauMax) {
    if (dn[tau] < schwelle) {
      while (tau + 1 < tauMax && dn[tau + 1] < dn[tau]) tau++;
      gefunden = tau; break;
    }
    tau++;
  }
  if (gefunden <= 0) return null;
  let genau = gefunden;
  if (gefunden > 1 && gefunden < tauMax) {
    const a = dn[gefunden - 1], b = dn[gefunden], c = dn[gefunden + 1];
    const nenner = a + c - 2 * b;
    if (Math.abs(nenner) > 1e-9) genau = gefunden + (a - c) / (2 * nenner);
  }
  return rate / genau;
}

/** Analysiert ein Fenster: liefert {midi|null, pegel 0..1}. */
/** Empfindlichkeit 0..1 → Lautstärke-Schwelle in dB (0 = nur laut, 1 = hört auch leises Singen). */
export function schwelleAus(empf) { return -36 - 30 * Math.max(0, Math.min(1, empf)); }
export const EMPF_STANDARD = 0.7;
export function gespeicherteEmpfindlichkeit() {
  const v = parseFloat(localStorage.getItem("bf-empf"));
  return Number.isFinite(v) ? v : EMPF_STANDARD;
}

export function analysieren(x, rate, schwelleDB = -48, yinSchwelle = 0.15) {
  let summe = 0;
  for (let i = 0; i < x.length; i++) summe += x[i] * x[i];
  const rms = Math.sqrt(summe / x.length);
  const db = 20 * Math.log10(Math.max(rms, 1e-7));
  // Pegel ab der Schwelle gemessen: Wer empfindlich stellt, wird auch bei leisem Singen „voll“ angezeigt
  const pegel = Math.max(0, Math.min(1, (db - schwelleDB + 8) / 40));
  if (db <= schwelleDB) return { midi: null, pegel };
  const f = yin(x, rate, yinSchwelle);
  if (!f) return { midi: null, pegel };
  const midi = 69 + 12 * Math.log2(f / 440);
  if (midi <= 30 || midi >= 96) return { midi: null, pegel };
  return { midi, pegel };
}

/** Mikrofon: ruft meldung(midi, pegel) etwa 45-mal pro Sekunde auf. */
export class Mikrofon {
  constructor(meldung, ctx = null) {
    this.meldung = meldung; this.fremderCtx = ctx; this.ctx = null;
    this.empfindlichkeit = gespeicherteEmpfindlichkeit();
  }

  /** Regler 0..1; wird gemerkt und gilt sofort. */
  setzeEmpfindlichkeit(v) {
    this.empfindlichkeit = Math.max(0, Math.min(1, v));
    try { localStorage.setItem("bf-empf", String(this.empfindlichkeit)); } catch {}
  }

  async starten() {
    // Wichtig für iPhone/iPad: Den Ton-Baustein sofort beim Antippen anlegen und starten.
    // Erst nach der Mikrofon-Frage angelegt, bleibt er bei Safari stumm „angehalten“.
    const ctx = this.fremderCtx || new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    const anlauf = ctx.state !== "running" ? ctx.resume().catch(() => {}) : null;
    const strom = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.strom = strom;
    if (ctx.state !== "running") {
      await Promise.race([anlauf || ctx.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, 1500))]);
    }
    const quelle = ctx.createMediaStreamSource(strom);
    // kleineres Fenster und kürzerer Schritt: Ton wird schneller erkannt (ca. 45-mal pro Sekunde, mehr überlastet das iPad)
    const fenster = 1536, schritt = 1024;
    const knoten = ctx.createScriptProcessor(1024, 1, 1);
    let puffer = new Float32Array(0);
    knoten.onaudioprocess = (e) => {
      const neu = e.inputBuffer.getChannelData(0);
      const p = new Float32Array(puffer.length + neu.length);
      p.set(puffer); p.set(neu, puffer.length);
      puffer = p;
      while (puffer.length >= fenster) {
        const e_ = this.empfindlichkeit;
        const { midi, pegel } = analysieren(puffer.subarray(0, fenster), ctx.sampleRate, schwelleAus(e_), 0.12 + 0.1 * e_);
        puffer = puffer.slice(schritt);
        this.meldung(midi, pegel);
      }
    };
    // stumm weiterleiten, damit Safari den Knoten laufen lässt
    const stumm = ctx.createGain(); stumm.gain.value = 0;
    quelle.connect(knoten); knoten.connect(stumm); stumm.connect(ctx.destination);
    this.knoten = knoten;
    if (ctx.state !== "running") {
      const f = new Error("Ton ist noch gesperrt – bitte einmal tippen");
      f.name = "TonGesperrt";
      throw f;
    }
  }

  /** Nach „TonGesperrt“: bei einem Antippen aufrufen. */
  async fortsetzen() { await this.ctx?.resume(); return this.ctx?.state === "running"; }

  get laeuft() { return this.ctx?.state === "running" && !!this.strom; }

  stoppen() {
    this.strom?.getTracks().forEach((t) => t.stop());
    try { this.knoten?.disconnect(); } catch {}
    if (!this.fremderCtx) this.ctx?.close();
    this.ctx = null;
  }
}
