// Bühne frei: Liederspeicher im Browser (IndexedDB) und Lied-Pakete (.buehne)
//
// Paketformat: "BFL1" | uint32 LE Länge des Kopfes | Kopf (JSON, UTF-8) | Dateien hintereinander.
// Kopf: { lied: {...}, dateien: [{ rolle: "musik"|"ohne"|"cover", typ, laenge }] }

const DB = "buehne-frei", V = 1;
let dbPromise;
function db() {
  dbPromise ??= new Promise((ok, fehler) => {
    const r = indexedDB.open(DB, V);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("lieder", { keyPath: "id" });   // Angaben ohne Ton
      d.createObjectStore("dateien");                     // Schlüssel "<id>/<rolle>" → Blob
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fehler(r.error);
  });
  return dbPromise;
}

function anfrage(r) { return new Promise((ok, fehler) => { r.onsuccess = () => ok(r.result); r.onerror = () => fehler(r.error); }); }
async function speicher(namen, modus = "readonly") {
  const d = await db();
  const tx = d.transaction(namen, modus);
  return { tx, s: (n) => tx.objectStore(n), fertig: new Promise((ok, f) => { tx.oncomplete = ok; tx.onerror = () => f(tx.error); tx.onabort = () => f(tx.error); }) };
}

/** Bittet den Browser, die Lieder nicht von selbst zu löschen. */
export async function dauerhaftSpeichern() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}
export async function speicherStand() {
  try { return await navigator.storage?.estimate?.(); } catch { return null; }
}

export async function alleLieder() {
  const { s } = await speicher(["lieder"]);
  const l = await anfrage(s("lieder").getAll());
  return l.sort((a, b) => (a.titel || "").localeCompare(b.titel || "", "de"));
}

export async function liedSpeichern(lied) {
  const { s, fertig } = await speicher(["lieder"], "readwrite");
  s("lieder").put(lied);
  await fertig;
}

export async function datei(id, rolle) {
  const { s } = await speicher(["dateien"]);
  return anfrage(s("dateien").get(id + "/" + rolle));
}

export async function liedLoeschen(id) {
  const { s, fertig } = await speicher(["lieder", "dateien"], "readwrite");
  s("lieder").delete(id);
  for (const r of ["musik", "ohne", "cover"]) s("dateien").delete(id + "/" + r);
  await fertig;
}

/** Liest ein .buehne-Paket und speichert es. Gibt das Lied zurück. */
export async function paketEinlesen(file) {
  const kopfBytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const magie = new TextDecoder().decode(kopfBytes.slice(0, 4));
  if (magie !== "BFL1") throw new Error(file.name + " ist kein Bühne-frei-Lied");
  const laenge = new DataView(kopfBytes.buffer).getUint32(4, true);
  const kopf = JSON.parse(new TextDecoder().decode(await file.slice(8, 8 + laenge).arrayBuffer()));
  const lied = kopf.lied;
  lied.bestenliste ??= [];
  lied.textVersatz ??= 0;
  lied.hinzugefuegt = Date.now();
  const blobs = [];
  let pos = 8 + laenge;
  for (const d of kopf.dateien) {
    // als echter Blob kopieren, damit er unabhängig von der Datei gespeichert bleibt
    const daten = await file.slice(pos, pos + d.laenge).arrayBuffer();
    blobs.push([lied.id + "/" + d.rolle, new Blob([daten], { type: d.typ })]);
    pos += d.laenge;
  }
  // gleiches Lied schon da (neu gepackt)? Dann ersetzen und Bestenliste behalten
  const alt = (await alleLieder()).find((x) => (x.titel || "").toLowerCase() === (lied.titel || "").toLowerCase()
    && (x.interpret || "").toLowerCase() === (lied.interpret || "").toLowerCase());
  if (alt) {
    lied.bestenliste = alt.bestenliste || [];
    await liedLoeschen(alt.id);
  }
  lied.hatOhne = kopf.dateien.some((d) => d.rolle === "ohne");
  lied.hatCover = kopf.dateien.some((d) => d.rolle === "cover");
  const { s, fertig } = await speicher(["lieder", "dateien"], "readwrite");
  for (const [k, b] of blobs) s("dateien").put(b, k);
  s("lieder").put(lied);
  await fertig;
  return lied;
}
