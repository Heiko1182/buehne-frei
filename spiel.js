// Bühne frei: Spielablauf und Wertung (gleiche Regeln wie in der iPad-App)
import { Abspieler } from "./abspieler.js";
import * as L from "./lieder.js";

export const FARBEN = ["#33bfff", "#8cf259", "#ff598c", "#ffbf33", "#bf80ff", "#4dffd9"];
export const SCHWIERIGKEIT = { party: 2.5, leicht: 2.0, mittel: 1.3, schwer: 0.8 };

function abstand(gesungen, ziel) {
  let d = (gesungen - ziel) % 12;
  if (d > 6) d -= 12;
  if (d < -6) d += 12;
  return d;
}

export class Spiel {
  constructor(aenderung) {
    this.aenderung = aenderung;   // wird bei jeder sichtbaren Änderung aufgerufen
    this.lieder = [];
    this.spieler = [];             // {id,name,farbe,singtMit,verbunden,punkteLied,punkteGesamt,gesungeneLieder,spur,ton,pegel,trifft}
    this.phase = "auswahl";        // auswahl | laedt | singt | pause | ergebnis
    this.lied = null;
    this.stimme = 1;
    this.schwierigkeit = localStorage.getItem("bf-schwierigkeit") || "party";
    this.verzoegerungMS = Number(localStorage.getItem("bf-verzoegerung") ?? 350);
    this.letzteErgebnisse = [];
    this.abspieler = null;
    this.fehler = null;
  }

  async liederLaden() { this.lieder = await L.alleLieder(); this.aenderung(); }

  // ---------- Spieler ----------
  spielerHolen(id, name) {
    let s = this.spieler.find((x) => x.id === id);
    if (!s) {
      const belegt = new Set(this.spieler.map((x) => x.farbe));
      let farbe = 0; while (belegt.has(farbe)) farbe++;
      s = { id, name: name || "Gast", farbe, singtMit: true, verbunden: true, punkteLied: 0, punkteGesamt: 0,
            gesungeneLieder: 0, spur: [], ton: null, pegel: 0, trifft: false, roh: [], luecke: 0, verlauf: [], letzteZeit: null };
      this.spieler.push(s);
    }
    if (name) s.name = name;
    s.verbunden = true;
    this.aenderung();
    return s;
  }
  spielerEntfernen(id) { this.spieler = this.spieler.filter((s) => s.id !== id); this.aenderung(); }
  anzeigePunkte(s) { return Math.min(10000, Math.round(s.punkteLied)); }
  get partytabelle() { return [...this.spieler].sort((a, b) => b.punkteGesamt - a.punkteGesamt); }

  // ---------- Ablauf ----------
  async starten(id) {
    const l = this.lieder.find((x) => x.id === id);
    if (!l) return;
    this.stoppen();
    this.lied = l; this.phase = "laedt"; this.fehler = null; this.aenderung();
    try {
      const a = new Abspieler();
      const musik = await L.datei(l.id, "musik");
      const ohne = l.hatOhne ? await L.datei(l.id, "ohne") : null;
      await a.laden(musik, ohne);
      if (this.lied !== l) return;   // inzwischen abgebrochen
      this.abspieler = a;
      a.setzeStimme(this.stimme);
      a.ende = () => this.abschliessen();
    } catch (e) {
      this.fehler = "Lied lässt sich nicht abspielen: " + e.message;
      this.phase = "auswahl"; this.lied = null; this.aenderung(); return;
    }
    const noten = this.notenVon(l);
    this.gewichtGesamt = Math.max(0.001, noten.reduce((s, n) => s + n.dauer * (n.art === "gold" ? 2 : 1), 0));
    this.zeilenZeitGesamt = l.zeilen?.length ? Math.max(0.001, l.zeilen.reduce((s, z) => s + (z.ende - z.start), 0))
      : Math.max(1, (l.dauer || 180) * 0.6);   // ohne Text: etwa 60 % des Lieds wird gesungen
    for (const s of this.spieler) Object.assign(s, { punkteLied: 0, spur: [], letzteZeit: null, verlauf: [], trifft: false, zeile: -1, zSoll: 0, zIst: 0 });
    this.abspieler.abspielen();
    this.phase = "singt";
    clearInterval(this.takt);
    this.takt = setInterval(() => this.pruefeEnde(), 250);
    this.aenderung();
  }

  pauseUmschalten() {
    const a = this.abspieler; if (!a) return;
    if (this.phase === "singt") { a.pausieren(); this.phase = "pause"; }
    else if (this.phase === "pause") { a.abspielen(); this.phase = "singt"; }
    this.aenderung();
  }

  beenden() { if (this.phase === "singt" || this.phase === "pause") this.abschliessen(); }

  stoppen() {
    clearInterval(this.takt);
    this.abspieler?.stoppen(); this.abspieler = null;
    if (this.phase !== "ergebnis") this.phase = "auswahl";
  }

  zurueck() { this.stoppen(); this.phase = "auswahl"; this.lied = null; this.aenderung(); }

  pruefeEnde() {
    const l = this.lied, a = this.abspieler;
    if (this.phase !== "singt" || !l || !a) return;
    const letzte = l.zeilen?.length ? l.zeilen[l.zeilen.length - 1].ende : 0;
    const ende = Math.max(a.dauer ?? l.dauer ?? 0, letzte + 2);
    if (a.zeit >= ende - 0.3) this.abschliessen();
  }

  async abschliessen() {
    clearInterval(this.takt);
    this.abspieler?.stoppen(); this.abspieler = null;
    const l = this.lied;
    if (!l) { this.phase = "auswahl"; this.aenderung(); return; }
    const mit = this.spieler.filter((s) => s.singtMit);
    this.letzteErgebnisse = mit.map((s) => ({ name: s.name, farbe: s.farbe, punkte: this.anzeigePunkte(s) }))
      .sort((a, b) => b.punkte - a.punkte);
    for (const s of mit) {
      s.punkteGesamt += this.anzeigePunkte(s);
      s.gesungeneLieder += 1;
      l.bestenliste.push({ name: s.name, punkte: this.anzeigePunkte(s), datum: Date.now() });
    }
    l.bestenliste.sort((a, b) => b.punkte - a.punkte);
    l.bestenliste = l.bestenliste.slice(0, 10);
    await L.liedSpeichern(l);
    this.phase = "ergebnis";
    this.aenderung();
  }

  neueParty() { for (const s of this.spieler) { s.punkteGesamt = 0; s.gesungeneLieder = 0; } this.aenderung(); }

  // ---------- Einstellungen ----------
  setzeStimme(v) { this.stimme = v; this.abspieler?.setzeStimme(v); this.aenderung(); }
  setzeSchwierigkeit(v) { if (SCHWIERIGKEIT[v]) { this.schwierigkeit = v; localStorage.setItem("bf-schwierigkeit", v); this.aenderung(); } }
  setzeVerzoegerung(ms) { this.verzoegerungMS = Math.max(0, Math.min(2000, ms)); localStorage.setItem("bf-verzoegerung", this.verzoegerungMS); this.aenderung(); }
  async versatzAendern(delta) {
    if (!this.lied) return;
    this.lied.textVersatz = Math.round(((this.lied.textVersatz || 0) + delta) * 10) / 10;
    await L.liedSpeichern(this.lied);
    this.aenderung();
  }

  // ---------- Zeit ----------
  get liedzeit() { return (this.abspieler?.zeit ?? 0) - (this.lied?.textVersatz ?? 0); }
  get wertungszeit() { return this.liedzeit - this.verzoegerungMS / 1000; }

  /** Im Party-Modus werden nahe beieinanderliegende, ähnlich hohe Balken zu einem langen zusammengefasst. */
  notenVon(l) {
    const roh = l?.noten || [];
    if (this.schwierigkeit !== "party" || !roh.length) return roh;
    if (l._party) return l._party;
    const raus = [];
    for (const n of [...roh].sort((a, b) => a.start - b.start)) {
      const v = raus[raus.length - 1];
      const luecke = v ? n.start - (v.start + v.dauer) : 99;
      const gleichArt = v && (v.art === "frei") === (n.art === "frei");
      if (v && gleichArt && luecke < 0.4 && (n.art === "frei" || Math.abs(n.midi - v.midi) <= 3)) {
        const ende = Math.max(v.start + v.dauer, n.start + n.dauer);
        v.midi = Math.round((v.midi * v.dauer + n.midi * n.dauer) / (v.dauer + n.dauer));
        v.dauer = ende - v.start;
        if (n.art === "gold") v.art = "gold";
      } else raus.push({ ...n });
    }
    // sehr kurze Reste an den Nachbarn hängen
    l._party = raus.filter((n, i) => n.dauer >= 0.25 || !raus[i - 1] || ((raus[i - 1].dauer += n.dauer), false));
    return l._party;
  }

  aktiveNote(t) {
    const n = this.notenVon(this.lied); if (!n?.length) return null;
    let lo = 0, hi = n.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (n[m].start <= t) lo = m; else hi = m - 1; }
    const x = n[lo];
    return x.start <= t && t < x.start + x.dauer ? x : null;
  }
  aktiveZeile(t) { return (this.lied?.zeilen || []).findIndex((z) => z.start <= t && t < z.ende); }

  // ---------- Wertung ----------
  /** Wie viele Halbtöne dieser Sänger danebenliegen darf. Im Party-Modus passt sich das je Sänger an. */
  toleranz(s) {
    if (this.schwierigkeit !== "party") return SCHWIERIGKEIT[this.schwierigkeit];
    return s.partyTol ?? SCHWIERIGKEIT.party;
  }

  // Nach jeder Zeile: wer viel trifft, muss genauer singen; wer wenig trifft, bekommt mehr Spielraum.
  zeileAuswerten(s) {
    if (this.schwierigkeit !== "party" || s.zSoll < 0.5) return;
    const quote = s.zIst / s.zSoll;
    let tol = s.partyTol ?? SCHWIERIGKEIT.party;
    if (quote > 0.75) tol -= 0.3;
    else if (quote < 0.35) tol += 0.4;
    s.partyTol = Math.max(0.7, Math.min(3.5, Math.round(tol * 10) / 10));
  }

  glaetten(s, midi) {
    if (midi != null) {
      const letzter = s.roh[s.roh.length - 1];
      if (letzter != null && Math.abs(midi - letzter) > 7) s.roh = [];
      s.roh.push(midi);
      if (s.roh.length > 5) s.roh.shift();
      s.luecke = 0;
    } else {
      s.luecke += 1;
      if (s.luecke > 2) s.roh = [];
    }
    if (s.roh.length < 2) return null;
    return [...s.roh].sort((a, b) => a - b)[s.roh.length >> 1];
  }

  werte(s, rohMidi, pegel) {
    const midi = this.glaetten(s, rohMidi);
    s.ton = midi; s.pegel = pegel;
    const l = this.lied;
    if (this.phase !== "singt" || !s.singtMit || !l) { s.trifft = false; return; }
    const t = this.wertungszeit;
    const dt = Math.max(0, Math.min(0.15, t - (s.letzteZeit ?? t)));
    s.letzteZeit = t;
    s.spur.push({ t, midi });
    if (s.spur.length > 400) s.spur.splice(0, s.spur.length - 400);
    let getroffen = false;
    if (l.noten?.length) {
      const zi = this.aktiveZeile(t);
      if (zi >= 0 && zi !== s.zeile) { if (s.zeile >= 0) this.zeileAuswerten(s); s.zeile = zi; s.zSoll = 0; s.zIst = 0; }
      const n = this.aktiveNote(t);
      if (n) s.zSoll += dt;
      // „frei“: jeder gesungene Ton zählt; sonst muss er nah genug an der Note liegen
      const nah = n && (n.art === "frei" ? (midi != null || pegel > 0.3) : (midi != null && Math.abs(abstand(midi, n.midi)) <= this.toleranz(s)));
      if (nah) {
        getroffen = true;
        s.zIst += dt;
        s.punkteLied += dt * (n.art === "gold" ? 2 : 1) * 10000 / this.gewichtGesamt;
      }
    } else if ((!l.zeilen?.length || this.aktiveZeile(t) >= 0) && midi != null) {
      s.verlauf.push(midi);
      if (s.verlauf.length > 8) s.verlauf.shift();
      const mittel = s.verlauf.reduce((a, b) => a + b, 0) / s.verlauf.length;
      const streuung = Math.sqrt(s.verlauf.reduce((a, b) => a + (b - mittel) ** 2, 0) / s.verlauf.length);
      const ruhe = Math.max(0, 1 - streuung / 1.5);
      getroffen = ruhe > 0.5;
      s.punkteLied += dt * 10000 / this.zeilenZeitGesamt * (0.6 + 0.4 * ruhe);
    }
    s.trifft = getroffen;
  }
}
