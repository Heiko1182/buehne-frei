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
    // Gesangsstimme eines Handys (Ton-Leitung), damit sie über die Lautsprecher mitlaufen kann
    peer.on("call", (call) => {
      call.answer();
      call.on("stream", (strom) => this.ereignis("stimme", call.peer, { strom, call }));
      call.on("close", () => this.ereignis("stimmeWeg", call.peer));
      call.on("error", () => {});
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
    const peer = new window.Peer(PRAEFIX + "gast-" + this.ich);
    this.peer = peer;
    peer.on("open", () => this.verbinden());
    peer.on("disconnected", () => setTimeout(() => !peer.destroyed && peer.reconnect(), 2000));
    peer.on("error", (e) => {
      if (e.type === "unavailable-id") { peer.destroy(); setTimeout(() => this.starten(), 4000); return; }
      if (e.type === "peer-unavailable") { this.ereignis("keine-buehne"); setTimeout(() => this.verbinden(), 3000); return; }
      this.ereignis("fehler", e.type);
    });
  }

  verbinden() {
    if (this.conn?.open) return;
    const c = this.peer.connect(PRAEFIX + this.raum, { reliable: true, serialization: "json" });
    this.conn = c;
    c.on("open", () => { this.ereignis("verbunden"); this.anrufen(); });
    c.on("data", (d) => this.ereignis("daten", d));
    c.on("close", () => { this.ereignis("sucht"); setTimeout(() => this.verbinden(), 1500); });
  }

  senden(daten) { if (this.conn?.open) this.conn.send(daten); }

  /** Mikrofon-Ton zur Bühne schicken (oder mit null beenden). */
  stimmeSenden(strom) {
    this.strom = strom;
    if (!strom) { try { this.anruf?.close(); } catch {} this.anruf = null; return; }
    this.anrufen();
  }

  anrufen() {
    if (!this.strom || !this.peer || !this.conn?.open) return;
    try { this.anruf?.close(); } catch {}
    this.anruf = this.peer.call(PRAEFIX + this.raum, this.strom);
  }
}
