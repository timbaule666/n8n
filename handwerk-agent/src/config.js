'use strict';
// Handwerk-Agent (Anfragen & Angebote, Handwerk & Bau): zentrale Config aus Google Sheets.
// Ein Spreadsheet mit zwei Blättern, beide ohne Tabellen-Spalten – alles steht untereinander:
//
//   Blatt "Regeln"                                 Blatt "Kunden"
//   # Alle Gewerke                                 # Kunde: mueller-shk
//   Anfrage erkennen: Bitte um Angebot             Firmenname: Müller SHK GmbH
//   Hinweis: Immer freundlich und kurz antworten   Gewerk: SHK
//   # SHK                                          Postfach: angebote@mueller-shk.de
//   Pflichtangabe: Art der Anlage | Um welche …    …
//   Angebot erkennen: KVA                          Hinweis: Notdienst nur werktags  (eigene Regel)
//
// Abschnitt = Zeile, die mit # beginnt. Regel/Einstellung = "Art: Inhalt" in einer Zelle (oder Art in Spalte A,
// Inhalt in Spalte B). Zeilen mit // sind Kommentare. Neue Regeln = einfach eine Zeile darunter schreiben.
// Reine Funktionen.

const ARTEN = Object.freeze({
	anfrage_erkennen: 'Anfrage erkennen',
	angebot_erkennen: 'Angebot erkennen',
	pflichtangabe: 'Pflichtangabe',
	angabe: 'Angabe',
	hinweis: 'Hinweis',
	nachfass_satz: 'Nachfass-Satz',
	ignorieren: 'Ignorieren',
});

/** Einstellungen eines Kunden: Schlüssel, Bezeichnung im Sheet (und weitere Schreibweisen), Art, Vorgabe. */
const KUNDEN_FELDER = Object.freeze([
	// Optional ('' = nicht genutzt): Workflow-ID (für den Fehler-Alarm), Teams und Telegram (kommen in einer späteren Stufe).
	['firmenname', ['Firmenname', 'Name'], 'text', undefined],
	['gewerk', ['Gewerk'], 'gewerk', undefined],
	['aktiv', ['Aktiv'], 'janein', true],
	['workflow_id', ['Workflow-ID', 'Workflow'], 'text', ''],
	['postfach', ['Postfach', 'E-Mail'], 'text', undefined],
	['teams_team_id', ['Teams Team-ID', 'Team-ID'], 'text', ''],
	['teams_kanal_id', ['Teams Kanal-ID', 'Kanal-ID'], 'text', ''],
	['telegram_chat_id', ['Telegram Chat-ID', 'Telegram'], 'text', ''],
	['nachfassen_tage', ['Nachfassen nach Tagen', 'Nachfassen nach'], 'zahl', 3],
	['nachfassen_anzahl', ['Anzahl Nachfass-Entwürfe', 'Nachfass-Entwürfe'], 'zahl', 1],
	['frist_art', ['Fristart', 'Frist-Art'], 'fristart', 'werktage'],
	['bundesland', ['Bundesland'], 'bundesland', ''],
	['freie_tage', ['Freie Tage', 'Betriebsferien'], 'liste', []],
	['arbeitstage', ['Arbeitstage'], 'tage', [1, 2, 3, 4, 5]],
	['arbeitszeit_von', ['Arbeitszeit von'], 'uhrzeit', '07:00'],
	['arbeitszeit_bis', ['Arbeitszeit bis'], 'uhrzeit', '17:00'],
	['zeitzone', ['Zeitzone'], 'text', 'Europe/Berlin'],
	['sprache', ['Sprache'], 'sprache', 'de'],
	['anrede', ['Anrede'], 'anrede', 'Sie'],
	['signatur', ['Signatur'], 'text', 'Mit freundlichen Grüßen'],
	['wochenbericht', ['Wochenbericht'], 'janein', true],
	['aufbewahrung_tage', ['Aufbewahrung Tage', 'Aufbewahrung'], 'zahl', 30],
	// Outlook-Labels (leer = Vorgabe aus src/labels.js)
	['label_anfrage_rueckfrage', ['Label Anfrage Rückfrage'], 'text', ''],
	['label_anfrage_vollstaendig', ['Label Anfrage vollständig'], 'text', ''],
	['label_fremdes_gewerk', ['Label fremdes Gewerk'], 'text', ''],
	['label_dringend', ['Label dringend'], 'text', ''],
	['label_pruefen', ['Label bitte prüfen'], 'text', ''],
	['label_angebot_offen', ['Label Angebot offen'], 'text', ''],
	['label_angebot_beantwortet', ['Label Angebot beantwortet'], 'text', ''],
	['label_angebot_nachgefasst', ['Label Angebot nachgefasst'], 'text', ''],
	['label_angebot_unzustellbar', ['Label Angebot unzustellbar'], 'text', ''],
]);

const BUNDESLAENDER = Object.freeze(['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH']);
const KUNDE_ID = /^[a-z0-9][a-z0-9_-]{1,40}$/;
const UHRZEIT = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_TEXT = 500;

function text(s) {
	return String(s ?? '');
}

/** Für Vergleiche: klein, ohne Umlaute, Leer-/Bindestriche zu _. */
function norm(s) {
	return text(s).trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[\s\-/]+/g, '_').replace(/[^a-z0-9_]/g, '');
}

/** Gewerk-Name aus der Überschrift (z. B. "SHK", "Alle Gewerke") → Schlüssel (shk, alle). */
function gewerkId(name) {
	const n = norm(name);
	if (['alle', 'alle_gewerke', 'allgemein'].includes(n)) return 'alle';
	return n;
}

/**
 * Blatt (values aus der Sheets-API) in Abschnitte mit Zeilen zerlegen.
 * @returns {Array<{ titel: string, zeile: number, eintraege: Array<{ art: string, inhalt: string, zeile: number }>, fehler: string[] }>}
 *   zeile = Zeilennummer im Sheet (1-basiert). Zeilen vor dem ersten Abschnitt landen im Abschnitt mit titel ''.
 */
function abschnitte(values) {
	const zeilen = Array.isArray(values) ? values : [];
	const raus = [{ titel: '', zeile: 0, eintraege: [], fehler: [] }];
	zeilen.forEach((z, i) => {
		const nr = i + 1;
		const a = text(Array.isArray(z) ? z[0] : z).trim();
		const b = text(Array.isArray(z) ? z[1] : '').trim();
		if (!a && !b) return;
		if (a.startsWith('//')) return;
		if (a.startsWith('#')) {
			raus.push({ titel: a.replace(/^#+/, '').trim(), zeile: nr, eintraege: [], fehler: [] });
			return;
		}
		const akt = raus[raus.length - 1];
		let art;
		let inhalt;
		if (b) {
			art = a.replace(/:\s*$/, '');
			inhalt = b;
		} else {
			const p = a.indexOf(':');
			if (p < 1) {
				akt.fehler.push(`Zeile ${nr}: "Art: Inhalt" erwartet`);
				return;
			}
			art = a.slice(0, p);
			inhalt = a.slice(p + 1);
		}
		akt.eintraege.push({ art: art.trim(), inhalt: inhalt.replace(/\\n/g, '\n').trim(), zeile: nr });
	});
	return raus.filter((x, i) => i > 0 || x.eintraege.length || x.fehler.length);
}

function leereRegeln() {
	return { anfrage_erkennen: [], angebot_erkennen: [], pflichtangabe: [], angabe: [], hinweis: [], nachfass_satz: [], ignorieren: [] };
}

/** Eine Regelzeile einlesen. @returns {{ ok: true, art, wert } | { ok: false, fehler }} */
function regel(e) {
	const art = Object.keys(ARTEN).find((k) => norm(ARTEN[k]) === norm(e.art));
	if (!art) return { ok: false, fehler: `Zeile ${e.zeile}: unbekannte Art "${text(e.art).slice(0, 40)}" (erlaubt: ${Object.values(ARTEN).join(', ')})` };
	const inhalt = text(e.inhalt).trim();
	if (!inhalt) return { ok: false, fehler: `Zeile ${e.zeile}: ${ARTEN[art]} ohne Inhalt` };
	if (inhalt.length > MAX_TEXT) return { ok: false, fehler: `Zeile ${e.zeile}: zu lang (max. ${MAX_TEXT} Zeichen)` };
	if (/[<>]/.test(inhalt)) return { ok: false, fehler: `Zeile ${e.zeile}: < und > sind nicht erlaubt` };
	if (art === 'pflichtangabe' || art === 'angabe') {
		const [name, frage] = inhalt.split('|').map((x) => x.trim());
		if (!name) return { ok: false, fehler: `Zeile ${e.zeile}: ${ARTEN[art]} ohne Namen` };
		return { ok: true, art, wert: { name, frage: frage || '' } };
	}
	return { ok: true, art, wert: inhalt };
}

/**
 * Blatt "Regeln" einlesen.
 * @returns {{ gewerke: Object<string, { name: string, regeln }>, fehler: string[] }}  gewerke.alle = gilt für alle Gewerke
 */
function regelnLesen(values) {
	const gewerke = {};
	const fehler = [];
	for (const ab of abschnitte(values)) {
		fehler.push(...ab.fehler);
		if (!ab.titel) {
			if (ab.eintraege.length) fehler.push(`Zeile ${ab.eintraege[0].zeile}: Regel vor der ersten Überschrift (# Gewerk)`);
			continue;
		}
		const id = gewerkId(ab.titel);
		if (!id) {
			fehler.push(`Zeile ${ab.zeile}: Überschrift ohne Gewerk`);
			continue;
		}
		if (!gewerke[id]) gewerke[id] = { name: ab.titel, regeln: leereRegeln() };
		for (const e of ab.eintraege) {
			const r = regel(e);
			if (!r.ok) fehler.push(r.fehler);
			else gewerke[id].regeln[r.art].push(r.wert);
		}
	}
	return { gewerke, fehler };
}

/** Regeln für einen Kunden: Alle Gewerke + sein Gewerk + seine eigenen Regeln (Doppelte entfernt). */
function regelnFuer(gewerke, gewerk, eigene) {
	const r = leereRegeln();
	const quellen = [gewerke && gewerke.alle && gewerke.alle.regeln, gewerke && gewerke[gewerk] && gewerke[gewerk].regeln, eigene];
	for (const q of quellen) {
		if (!q) continue;
		for (const art of Object.keys(r)) {
			for (const w of q[art] || []) {
				const key = (x) => norm(typeof x === 'string' ? x : x.name);
				const i = r[art].findIndex((x) => key(x) === key(w));
				// Späterer Eintrag (Gewerk vor "Alle", Kunde vor Gewerk) ersetzt den früheren mit gleichem Namen.
				if (i >= 0) r[art][i] = w;
				else r[art].push(w);
			}
		}
	}
	return r;
}

function wert(art, roh, gewerkeIds) {
	const t = text(roh).trim();
	switch (art) {
		case 'zahl': {
			const n = Number(t.replace(/\./g, '').replace(',', '.'));
			return t !== '' && Number.isFinite(n) ? { ok: true, w: n } : { ok: false };
		}
		case 'janein':
			if (/^(ja|j|yes|true|1|x)$/i.test(t)) return { ok: true, w: true };
			if (/^(nein|n|no|false|0)$/i.test(t)) return { ok: true, w: false };
			return { ok: false };
		case 'liste': {
			const l = t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
			return l.every((x) => /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(x)) ? { ok: true, w: l } : { ok: false };
		}
		case 'tage': {
			const m = t.match(/^([1-7])\s*[-–]\s*([1-7])$/);
			if (m && Number(m[1]) <= Number(m[2])) return { ok: true, w: Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, i) => Number(m[1]) + i) };
			const l = t.split(/[,;\s]+/).filter(Boolean).map(Number);
			return l.length && l.every((x) => Number.isInteger(x) && x >= 1 && x <= 7) ? { ok: true, w: [...new Set(l)].sort() } : { ok: false };
		}
		case 'uhrzeit': {
			const u = t.replace(/^(\d):/, '0$1:').replace(/\s*uhr$/i, '');
			return UHRZEIT.test(u) ? { ok: true, w: u } : { ok: false };
		}
		case 'fristart':
			if (/^werktag/i.test(t)) return { ok: true, w: 'werktage' };
			if (/^kalendertag/i.test(t)) return { ok: true, w: 'kalendertage' };
			return { ok: false };
		case 'bundesland':
			return t === '' || BUNDESLAENDER.includes(t.toUpperCase()) ? { ok: true, w: t.toUpperCase() } : { ok: false };
		case 'sprache':
			return ['de', 'en'].includes(t.toLowerCase()) ? { ok: true, w: t.toLowerCase() } : { ok: false };
		case 'anrede':
			if (/^sie$/i.test(t)) return { ok: true, w: 'Sie' };
			if (/^du$/i.test(t)) return { ok: true, w: 'Du' };
			return { ok: false };
		case 'gewerk': {
			const g = gewerkId(t);
			return g && g !== 'alle' && (!gewerkeIds || gewerkeIds.includes(g)) ? { ok: true, w: g } : { ok: false };
		}
		default:
			return t && t.length <= MAX_TEXT && !/[<>]/.test(t) ? { ok: true, w: t.replace(/\\n/g, '\n') } : { ok: false };
	}
}

/** Prüfung der Pflichtformate (Postfach, Teams, Telegram, Zahlenbereiche). */
function feldPruefen(k, w) {
	if (k.startsWith('label_')) return w.length <= 60 && !/[,;]/.test(w);
	switch (k) {
		case 'postfach': return /^[^@<>\s]+@[^@<>\s]+\.[A-Za-z]{2,}$/.test(w);
		case 'teams_team_id': return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(w);
		case 'teams_kanal_id': return /^19:.+@thread\./.test(w);
		case 'telegram_chat_id': return /^-?\d{5,20}$/.test(w);
		case 'workflow_id': return /^[A-Za-z0-9]{8,40}$/.test(w);
		case 'nachfassen_tage': return Number.isInteger(w) && w >= 1 && w <= 30;
		case 'nachfassen_anzahl': return Number.isInteger(w) && w >= 1 && w <= 3;
		case 'aufbewahrung_tage': return Number.isInteger(w) && w >= 1 && w <= 365;
		case 'zeitzone': return /^[A-Za-z_]+\/[A-Za-z_]+$/.test(w);
		default: return true;
	}
}

/**
 * Blatt "Kunden" einlesen. Abschnitt "# Kunde: <kunde-id>"; Zeilen = Einstellungen oder eigene Regeln (Arten wie im Blatt Regeln).
 * @param gewerkeIds bekannte Gewerke aus dem Regel-Blatt (optional; dann wird das Gewerk dagegen geprüft)
 * @returns {{ kunden: Array<{ kunde_id, aktiv, workflow_id, cfg, regeln, fehler: string[] }>, fehler: string[] }}
 */
function kundenLesen(values, gewerkeIds) {
	const kunden = [];
	const fehler = [];
	const gesehen = new Set();
	for (const ab of abschnitte(values)) {
		if (!ab.titel) {
			fehler.push(...ab.fehler);
			if (ab.eintraege.length) fehler.push(`Zeile ${ab.eintraege[0].zeile}: Einstellung vor der ersten Überschrift (# Kunde: …)`);
			continue;
		}
		const m = ab.titel.match(/^kunde\s*:?\s*(.+)$/i);
		const kid = m ? m[1].trim().toLowerCase() : '';
		if (!m || !KUNDE_ID.test(kid)) {
			fehler.push(`Zeile ${ab.zeile}: Überschrift "# Kunde: <kürzel>" erwartet (Kürzel aus a–z, 0–9, - und _)`);
			continue;
		}
		if (gesehen.has(kid)) {
			fehler.push(`Zeile ${ab.zeile}: Kunde "${kid}" doppelt – nur der erste gilt`);
			continue;
		}
		gesehen.add(kid);
		const f = [...ab.fehler];
		const werte = {};
		const eigene = leereRegeln();
		for (const e of ab.eintraege) {
			const feld = KUNDEN_FELDER.find(([, namen]) => namen.some((n) => norm(n) === norm(e.art)));
			if (feld) {
				const [k, namen, art] = feld;
				if (werte[k] !== undefined) { f.push(`Zeile ${e.zeile}: ${namen[0]} doppelt`); continue; }
				if (text(e.inhalt).trim() === '' && art !== 'bundesland') continue;
				const r = wert(art, e.inhalt, gewerkeIds);
				if (!r.ok || !feldPruefen(k, r.w)) { f.push(`Zeile ${e.zeile}: ${namen[0]} ungültig`); continue; }
				werte[k] = r.w;
				continue;
			}
			const r = regel(e);
			if (r.ok) eigene[r.art].push(r.wert);
			else f.push(r.fehler.replace(/ \(erlaubt: .*\)$/, ' (weder Einstellung noch Regel)'));
		}
		for (const [k, namen, , vorgabe] of KUNDEN_FELDER) {
			if (werte[k] !== undefined) continue;
			if (vorgabe === undefined) f.push(`${namen[0]} fehlt`);
			else werte[k] = Array.isArray(vorgabe) ? [...vorgabe] : vorgabe;
		}
		if (werte.arbeitszeit_von && werte.arbeitszeit_bis && werte.arbeitszeit_von >= werte.arbeitszeit_bis) f.push('Arbeitszeit von/bis ungültig');
		kunden.push({ kunde_id: kid, aktiv: werte.aktiv === true && !f.length, workflow_id: text(werte.workflow_id), cfg: { kunde_id: kid, ...werte }, regeln: eigene, fehler: f });
	}
	return { kunden, fehler };
}

/** Alles zusammen: Regeln + Kunden; je Kunde die fertigen Regeln seines Gewerks. */
function laden(regelValues, kundenValues) {
	const r = regelnLesen(regelValues);
	const ids = Object.keys(r.gewerke).filter((g) => g !== 'alle');
	const k = kundenLesen(kundenValues, ids);
	const kunden = k.kunden.map((x) => ({ ...x, cfg: { ...x.cfg, gewerk_name: x.cfg.gewerk && r.gewerke[x.cfg.gewerk] ? r.gewerke[x.cfg.gewerk].name : '' }, regeln: regelnFuer(r.gewerke, x.cfg.gewerk, x.regeln) }));
	return { gewerke: r.gewerke, kunden, fehler: [...r.fehler.map((x) => `Regeln: ${x}`), ...k.fehler.map((x) => `Kunden: ${x}`)] };
}

function finden(kunden, { kunde_id, workflow_id } = {}) {
	const l = Array.isArray(kunden) ? kunden : [];
	if (kunde_id !== undefined) return l.find((k) => k.kunde_id === text(kunde_id).trim().toLowerCase()) || null;
	if (workflow_id !== undefined && text(workflow_id)) return l.find((k) => k.workflow_id === text(workflow_id)) || null;
	return null;
}

module.exports = { ARTEN, KUNDEN_FELDER, BUNDESLAENDER, norm, gewerkId, abschnitte, regel, regelnLesen, regelnFuer, wert, kundenLesen, laden, finden };
