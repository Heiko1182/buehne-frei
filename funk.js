// Bühne frei: Verbindung zwischen Bühne (iPad) und Handys über PeerJS.
// PeerJS vermittelt nur den Kontakt, die Daten laufen danach direkt im WLAN.
const PEERJS = "https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js";
export const PRAEFIX = "buehnefrei-";

let geladen;
export function peerjsLaden() {
  geladen ??= new Promise((ok, fehler) => {
    if (window.Peer) return ok();
    const s = document.createElement("script");
    s.src = PEERJS; s.onload = ok; s.onerror = () => fehler(new Error("PeerJS nicht erreichbar"));
    document.head.appendChild(s);
  });
  return geladen;
}

export function zufallsID(laenge = 6) {
  const z = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < laenge; i++) s += z[Math.floor(Math.random() * z.length)];
  return s;
}

/** Bühnen-Seite: nimmt Verbindungen an. ereignis(art, id, daten). */
export class Buehnenfunk {
  constructor(raum, ereignis) {
    this.raum = raum; this.ereignis = ereignis; this.verbindungen = new Map();
  }

  async starten() {
    await peerjsLaden();
    const peer = new window.Peer(PRAEFIX + this.raum);
    this.peer = peer;
    peer.on("open", () => this.ereignis("bereit"));
    peer.on("connection", (c) => {
      c.on("open", () => { this.verbindungen.set(c.peer, c); this.ereignis("verbunden", c.peer); });
      c.on("data", (d) => this.ereignis("daten", c.peer, typeof d === "string" ? JSON.parse(d) : d));
      c.on("close", () => { if (this.verbindungen.get(c.peer) === c) { this.verbindungen.delete(c.peer); this.ereignis("getrennt", c.peer); } });
      c.on("error", () => {});
    });
    peer.on("disconnected", () => setTimeout(() => !peer.destroyed && peer.reconnect(), 2000));
    peer.on("error", (e) => {
      // Raum noch vom letzten Öffnen belegt: kurz warten und neu versuchen
      if (e.type === "unavailable-id") { peer.destroy(); setTimeout(() => this.starten(), 4000); }
      this.ereignis("fehler", null, e.type);
    });
  }

  senden(id, daten) {
    const c = this.verbindungen.get(id);
    if (c?.open) c.send(daten);
  }

  allen(daten) { for (const id of this.verbindungen.keys()) this.senden(id, daten); }
}

/** Handy-Seite: verbindet sich mit dem Raum und hält die Verbindung. */
export class Handyfunk {
  constructor(raum, ereignis) {
    this.raum = raum; this.ereignis = ereignis;
    this.ich = localStorage.getItem("bf-geraet") || zufallsID(10);
    localStorage.setItem("bf-geraet", this.ich);
  }

  async starten() {
    await peerjsLaden();
    this.ereignis("sucht");
    // Jede Verbindung bekommt eine frische Kennung: Die alte hängt nach Schlafen oder Neuladen
    // oft noch minutenlang beim Vermittler fest und blockierte so das Wiederverbinden.
    // Wer man ist (Name, Farbe, Punkte), erkennt die Bühne an der festen Gerätenummer im „hallo“.
    const peer = new window.Peer(PRAEFIX + "gast-" + this.ich + "-" + zufallsID(4));
    this.zuletzt = Date.now();
    if (!this.waechter) {
      // Die Bühne schickt alle 2 s ein Lebenszeichen. Bleibt es aus, ist die Leitung tot (z. B. nach Bildschirmsperre).
      this.waechter = setInterval(() => { if (Date.now() - this.zuletzt > 8000) this.neuVerbinden(); }, 2000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && (!this.conn?.open || Date.now() - this.zuletzt > 3000)) this.neuVerbinden();
      });
    }
    this.peer = peer;
    peer.on("open", () => this.verbinden());
    peer.on("disconnected", () => setTimeout(() => !peer.destroyed && peer.reconnect(), 2000));
    peer.on("error", (e) => {
      if (e.type === "unavailable-id") { peer.destroy(); setTimeout(() => this.starten(), 500); return; }
      if (e.type === "peer-unavailable") { this.ereignis("keine-buehne"); setTimeout(() => this.verbinden(), 3000); return; }
      this.ereignis("fehler", e.type);
    });
  }

  verbinden() {
    if (this.conn?.open) return;
    const c = this.peer.connect(PRAEFIX + this.raum, { reliable: true, serialization: "json" });
    this.conn = c;
    c.on("open", () => this.ereignis("verbunden"));
    c.on("data", (d) => { this.zuletzt = Date.now(); if (d?.art !== "puls") this.ereignis("daten", d); });
    c.on("close", () => { if (this.conn !== c) return; this.ereignis("sucht"); setTimeout(() => this.verbinden(), 1500); });
  }

  /** Alles abbauen und frisch verbinden (Knopf „Neu verbinden“ und automatisch). */
  neuVerbinden() {
    if (this.baut && Date.now() - this.baut < 5000) return;
    this.baut = Date.now(); this.zuletzt = Date.now();
    const alt = this.conn; this.conn = null;
    try { alt?.close(); } catch {}
    try { this.peer?.destroy(); } catch {}
    this.starten().catch(() => this.ereignis("fehler", "neu"));
  }

  senden(daten) {
    if (daten?.art === "hallo") daten = { ...daten, geraet: this.ich };
    if (this.conn?.open) this.conn.send(daten);
  }
}
