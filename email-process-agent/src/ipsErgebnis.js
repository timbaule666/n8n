'use strict';
// IPS Angebotsüberwachung: Ergebnis eines Angebots (gewonnen / verloren) per Knopf in Teams eintragen.
// - Knöpfe in der Nachfass-Karte und im Wochenbericht öffnen einen Link auf den Webhook dieses Workflows
//   (Pfad ips-ergebnis-<kunde_id>). GET zeigt nur eine Bestätigungsseite, erst der Klick dort (POST) speichert.
//   So lösen Link-Vorschauen nichts aus.
// - Der Link enthält ein zufälliges Token; in der Tabelle steht nur dessen SHA-256-Hash (Spalte ergebnis_hashes,
//   höchstens 10 je Angebot). Ein Link gilt für genau ein Angebot und kann das Ergebnis später auch ändern.
// - Wird ein noch offenes Angebot als gewonnen/verloren markiert, wird nicht mehr nachgefasst (Status beendet).
// Reine Funktionen; crypto wird übergeben (im Code-Node require('crypto')).

const ERGEBNISSE = Object.freeze(['gewonnen', 'verloren']);
const TOKEN_MUSTER = /^[A-Za-z0-9_-]{43}$/;
const ANGEBOT_MUSTER = /^A-[0-9a-f-]{36}$/i;
const MAX_HASHES = 10;
const TAG_MS = 86400000;

function text(s) {
	return String(s ?? '');
}

function pfad(kunde_id) {
	return `ips-ergebnis-${text(kunde_id).trim().toLowerCase()}`;
}

function tokenHash(c, token) {
	return c.createHash('sha256').update(text(token), 'utf8').digest('hex');
}

/** Neues Token: { token, hash }. Gespeichert wird nur der Hash. */
function tokenErzeugen(c) {
	const token = c.randomBytes(32).toString('base64url');
	return { token, hash: tokenHash(c, token) };
}

function istToken(t) {
	return typeof t === 'string' && TOKEN_MUSTER.test(t);
}

/** Spalte ergebnis_hashes (JSON-Liste) lesen; Unbrauchbares wird ignoriert. */
function hashesLesen(roh) {
	let l = [];
	try { l = JSON.parse(text(roh) || '[]'); } catch (e) { l = []; }
	return Array.isArray(l) ? l.filter((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)) : [];
}

/** Hash anhängen (neueste zuletzt, höchstens 10). */
function hashHinzu(roh, hash) {
	const l = hashesLesen(roh).filter((h) => h !== hash);
	l.push(hash);
	return JSON.stringify(l.slice(-MAX_HASHES));
}

/** Basis-URL der Instanz aus $execution.resumeUrl (…/webhook-waiting/<id>). */
function basisUrl(resumeUrl) {
	const m = text(resumeUrl).match(/^(https:\/\/[^/\s]+(?:\/[^/\s]+)*?)\/webhook-waiting\//);
	if (!m) throw new Error('Basis-URL der Instanz nicht ermittelbar');
	return m[1];
}

function link({ basis, kunde_id, angebot_id, ergebnis, token }) {
	if (!ERGEBNISSE.includes(ergebnis)) throw new Error(`Unbekanntes Ergebnis "${ergebnis}"`);
	// Query von Hand bauen: die URL-Klassen gibt es in der Code-Umgebung von n8n nicht.
	const q = [['a', text(angebot_id)], ['e', ergebnis], ['t', text(token)]].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
	return `${text(basis).replace(/\/+$/, '')}/webhook/${pfad(kunde_id)}?${q}`;
}

/** Beide Links für ein Angebot mit einem neuen Token. */
function links({ c, basis, kunde_id, angebot_id }) {
	const t = tokenErzeugen(c);
	return {
		hash: t.hash,
		gewonnen: link({ basis, kunde_id, angebot_id, ergebnis: 'gewonnen', token: t.token }),
		verloren: link({ basis, kunde_id, angebot_id, ergebnis: 'verloren', token: t.token }),
	};
}

/** Abschnitt für eine Adaptive Card: Überschrift und zwei Knöpfe. */
function kartenKnoepfe(l, titel = 'Ergebnis eintragen') {
	return [
		{ type: 'TextBlock', text: titel, weight: 'bolder', wrap: true, spacing: 'Medium' },
		{
			type: 'ActionSet',
			spacing: 'Small',
			actions: [
				{ type: 'Action.OpenUrl', title: '🏆 Gewonnen', url: l.gewonnen, style: 'positive' },
				{ type: 'Action.OpenUrl', title: '✖ Verloren', url: l.verloren, style: 'destructive' },
			],
		},
	];
}

// ---------------------------------------------------------------- Webhook

/**
 * Anfrage des Ergebnis-Links lesen (Webhook-Ausgabe). GET: Werte aus der URL; POST: aus dem Formular.
 * @returns {{ methode, angebot_id, ergebnis, token, gueltig, hash }}
 */
function anfrageLesen(c, j) {
	const w = j || {};
	const body = w.body && typeof w.body === 'object' ? w.body : {};
	const post = text(w.method || '').toUpperCase() === 'POST' || Object.prototype.hasOwnProperty.call(body, 't');
	const q = post ? body : (w.query || {});
	const angebot_id = text(q.a).trim();
	const ergebnis = text(q.e).trim().toLowerCase();
	const token = text(q.t).trim();
	const gueltig = istToken(token) && ANGEBOT_MUSTER.test(angebot_id) && ERGEBNISSE.includes(ergebnis);
	return { methode: post ? 'POST' : 'GET', angebot_id, ergebnis, token, gueltig, hash: gueltig ? tokenHash(c, token) : '' };
}

/** Darf diese Anfrage das Angebot ändern? */
function pruefen({ anfrage, zeile, kunde_id }) {
	const a = anfrage || {};
	if (!a.gueltig) return { ok: false, status: 400, meldung: 'Dieser Link ist unvollständig oder beschädigt.' };
	if (!zeile || zeile.id === undefined || text(zeile.angebot_id) !== a.angebot_id || text(zeile.kunde_id) !== text(kunde_id)) {
		return { ok: false, status: 404, meldung: 'Zu diesem Link gibt es kein Angebot (mehr). Abgeschlossene Angebote werden nach der Aufbewahrungsfrist gelöscht.' };
	}
	if (!hashesLesen(zeile.ergebnis_hashes).includes(a.hash)) return { ok: false, status: 403, meldung: 'Dieser Link ist nicht gültig.' };
	return { ok: true };
}

/** Änderung an der Zeile. Offene Angebote werden beendet (kein Nachfassen mehr). */
function aenderung({ zeile, ergebnis, jetzt, aufbewahrung_tage }) {
	const j = new Date(jetzt);
	const a = { ergebnis, ergebnis_am: j.toISOString() };
	if (zeile && zeile.status === 'offen') {
		const tage = Number.isFinite(Number(aufbewahrung_tage)) && Number(aufbewahrung_tage) > 0 ? Number(aufbewahrung_tage) : 30;
		Object.assign(a, { status: 'beendet', grund: ergebnis, erledigt_am: j.toISOString(), loeschen_ab: new Date(j.getTime() + tage * TAG_MS).toISOString() });
	}
	return a;
}

// ---------------------------------------------------------------- Seiten

function esc(s) {
	return text(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const STIL = `body{font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;margin:0;background:#f4f5f7;color:#1d2433}
main{max-width:560px;margin:0 auto;padding:16px}.karte{background:#fff;border-radius:8px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:1.25rem;margin:0 0 12px}dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:0 0 16px}dt{color:#5b6475}dd{margin:0;overflow-wrap:anywhere}
button{font:inherit;font-size:1.05rem;padding:12px 18px;border-radius:6px;border:0;cursor:pointer;width:100%;color:#fff}
.gewonnen{background:#1f6f43}.verloren{background:#a3222b}.hinweis{color:#5b6475;font-size:.9rem}.ok{border-left:4px solid #1f6f43}.fehler{border-left:4px solid #a3222b}`;

function seite(titel, inhalt) {
	return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(titel)}</title><style>${STIL}</style></head><body><main>${inhalt}</main></body></html>`;
}

function datum(iso, zone) {
	const d = new Date(iso);
	return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('de-DE', { timeZone: zone || 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d) : '–';
}

function euro(n) {
	return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(n));
}

function eckdaten(zeile, zone) {
	const z = zeile || {};
	const b = z.betrag !== null && z.betrag !== undefined && z.betrag !== '' && Number(z.betrag) > 0 ? euro(z.betrag) : '–';
	return `<dl><dt>Angebot</dt><dd>${esc(z.betreff || '–')}</dd><dt>Verschickt</dt><dd>${esc(datum(z.gesendet_am, zone))}</dd><dt>Wert</dt><dd>${esc(b)}</dd>${z.ergebnis ? `<dt>Bisher</dt><dd>${esc(z.ergebnis)}</dd>` : ''}</dl>`;
}

/** GET: Bestätigungsseite (speichert noch nichts). */
function seiteBestaetigen({ zeile, anfrage, zone }) {
	const e = anfrage.ergebnis;
	const wort = e === 'gewonnen' ? 'Gewonnen' : 'Verloren';
	const offen = zeile && zeile.status === 'offen';
	return seite(`Angebot ${wort.toLowerCase()}?`, `<form class="karte" method="post">
<h1>Angebot als „${wort}“ eintragen?</h1>${eckdaten(zeile, zone)}
<input type="hidden" name="a" value="${esc(anfrage.angebot_id)}"><input type="hidden" name="e" value="${esc(e)}"><input type="hidden" name="t" value="${esc(anfrage.token)}">
<button class="${e}" type="submit">Ja, als „${wort}“ eintragen</button>
<p class="hinweis">${offen ? 'Das Angebot ist noch offen: Danach wird nicht mehr nachgefasst. ' : ''}Sie können das Ergebnis später über denselben Knopf ändern.</p></form>`);
}

function seiteGespeichert({ zeile, ergebnis, zone }) {
	const wort = ergebnis === 'gewonnen' ? 'Gewonnen' : 'Verloren';
	return seite('Gespeichert', `<div class="karte ok"><h1>Gespeichert: ${wort}</h1>${eckdaten({ ...zeile, ergebnis: '' }, zone)}<p class="hinweis">Das Ergebnis erscheint im nächsten Wochenbericht. Sie können dieses Fenster schließen.</p></div>`);
}

function seiteFehler(meldung) {
	return seite('Link nicht gültig', `<div class="karte fehler"><h1>Das hat nicht geklappt</h1><p>${esc(meldung)}</p></div>`);
}

/**
 * Antwort auf eine Anfrage: Seite, HTTP-Status und ggf. die Änderung an der Zeile.
 * @returns {{ status: number, html: string, aenderung: object|null }}
 */
function antwort({ anfrage, zeile, kunde_id, jetzt, zone, aufbewahrung_tage }) {
	const p = pruefen({ anfrage, zeile, kunde_id });
	if (!p.ok) return { status: p.status, html: seiteFehler(p.meldung), aenderung: null };
	if (anfrage.methode !== 'POST') return { status: 200, html: seiteBestaetigen({ zeile, anfrage, zone }), aenderung: null };
	return { status: 200, html: seiteGespeichert({ zeile, ergebnis: anfrage.ergebnis, zone }), aenderung: aenderung({ zeile, ergebnis: anfrage.ergebnis, jetzt, aufbewahrung_tage }) };
}

// ---------------------------------------------------------------- Wochenbericht

/** Beantwortete bzw. fertig nachgefasste Angebote der letzten `tage` Tage ohne Ergebnis (größte zuerst). */
function ohneErgebnis({ zeilen, jetzt, tage = 28, max = 8 }) {
	const grenze = new Date(jetzt).getTime() - tage * TAG_MS;
	return (zeilen || [])
		.filter((z) => z && z.angebot_id && !z.ergebnis && ['beantwortet', 'nachgefasst'].includes(z.status) && new Date(z.erledigt_am).getTime() >= grenze)
		.sort((a, b) => (Number(b.betrag) || 0) - (Number(a.betrag) || 0) || new Date(b.erledigt_am) - new Date(a.erledigt_am))
		.slice(0, max);
}

/** Zahlen zu Ergebnissen im Zeitraum [von, bis) (nach ergebnis_am) und die Quote über alle noch gespeicherten. */
function ergebnisZahlen({ zeilen, von, bis }) {
	const z = (zeilen || []).filter((x) => x && ERGEBNISSE.includes(x.ergebnis));
	const imZeitraum = (x) => { const t = new Date(x.ergebnis_am).getTime(); return Number.isFinite(t) && t >= von && t < bis; };
	const wert = (l) => l.reduce((s, x) => s + (Number(x.betrag) > 0 ? Number(x.betrag) : 0), 0);
	const g = z.filter((x) => x.ergebnis === 'gewonnen' && imZeitraum(x));
	const v = z.filter((x) => x.ergebnis === 'verloren' && imZeitraum(x));
	const alleG = z.filter((x) => x.ergebnis === 'gewonnen').length;
	return {
		gewonnen: g.length,
		wert_gewonnen: wert(g),
		verloren: v.length,
		wert_verloren: wert(v),
		quote: z.length ? Math.round((alleG / z.length) * 100) : null,
		quote_basis: z.length,
	};
}

/**
 * Wochenbericht ergänzen: Fakten zu Gewonnen/Verloren und eine Liste "Ergebnis noch offen" mit Knöpfen.
 * @param p.bericht   Ergebnis von ipsAngebot.wochenbericht
 * @param p.linksFuer (zeile) => { hash, gewonnen, verloren }
 * @returns {{ karte, zahlen, speichern: Array<{ id, ergebnis_hashes }> }}
 */
function berichtErgaenzen({ bericht, zeilen, jetzt, von, bis, zone, linksFuer }) {
	const karte = JSON.parse(JSON.stringify(bericht.karte));
	const ez = ergebnisZahlen({ zeilen, von, bis });
	const fs = karte.body.find((b) => b.type === 'FactSet');
	const mitWert = (n, w) => (w > 0 ? `${n} (${euro(w)})` : String(n));
	if (fs) {
		fs.facts.push({ title: 'Gewonnen', value: mitWert(ez.gewonnen, ez.wert_gewonnen) });
		fs.facts.push({ title: 'Verloren', value: mitWert(ez.verloren, ez.wert_verloren) });
		if (ez.quote !== null) fs.facts.push({ title: 'Abschlussquote', value: `${ez.quote} % (aus ${ez.quote_basis} eingetragenen)` });
	}
	const liste = ohneErgebnis({ zeilen, jetzt });
	const speichern = [];
	if (liste.length) {
		karte.body.push({ type: 'TextBlock', text: 'Ergebnis noch offen', weight: 'bolder', wrap: true, spacing: 'Large', separator: true });
		for (const z of liste) {
			const l = linksFuer(z);
			speichern.push({ id: z.id, ergebnis_hashes: hashHinzu(z.ergebnis_hashes, l.hash) });
			const wert = Number(z.betrag) > 0 ? ` · ${euro(z.betrag)}` : '';
			const wie = z.status === 'beantwortet' ? 'beantwortet' : 'ohne Antwort';
			karte.body.push({ type: 'TextBlock', text: `${text(z.betreff) || 'Angebot'}${wert}`, wrap: true, spacing: 'Medium' });
			karte.body.push({ type: 'TextBlock', text: `verschickt ${datum(z.gesendet_am, zone)} · ${wie}`, isSubtle: true, spacing: 'None', wrap: true });
			karte.body.push(kartenKnoepfe(l)[1]);
		}
	}
	return { karte, zahlen: { ...bericht.zahlen, ...ez, ohne_ergebnis: liste.length }, speichern };
}

module.exports = { ERGEBNISSE, pfad, tokenHash, tokenErzeugen, istToken, hashesLesen, hashHinzu, basisUrl, link, links, kartenKnoepfe, anfrageLesen, pruefen, aenderung, seiteBestaetigen, seiteGespeichert, seiteFehler, antwort, ohneErgebnis, ergebnisZahlen, berichtErgaenzen, esc };
