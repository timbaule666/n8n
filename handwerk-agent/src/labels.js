'use strict';
// Outlook-Labels (Kategorien) des Handwerk-Agenten. Je Mail höchstens zwei Agenten-Labels: ein Status + ggf. "Dringend".
// Labels, die der Betrieb selbst gesetzt hat, bleiben unangetastet. Namen kommen aus dem Sheet (Vorgaben unten).

/** Schlüssel → [Vorgabe-Name, Outlook-Farbe]. preset0 Rot, preset1 Orange, preset3 Gelb, preset4 Grün, preset7 Blau, preset8 Lila, preset12 Grau. */
const LABELS = Object.freeze({
	anfrage_rueckfrage: ['Anfrage – Rückfrage', 'preset3'],
	anfrage_vollstaendig: ['Anfrage – vollständig', 'preset4'],
	fremdes_gewerk: ['Fremdes Gewerk', 'preset12'],
	dringend: ['Dringend', 'preset0'],
	pruefen: ['Bitte prüfen', 'preset1'],
	angebot_offen: ['Angebot – offen', 'preset7'],
	angebot_beantwortet: ['Angebot – beantwortet', 'preset4'],
	angebot_nachgefasst: ['Angebot – nachgefasst', 'preset8'],
	angebot_unzustellbar: ['Angebot – unzustellbar', 'preset0'],
});
const MAX_AGENT_LABELS = 2;

function text(s) {
	return String(s ?? '');
}

function sauber(s) {
	// Kommas/Semikolons trennen in manchen Outlook-Versionen Kategorien → nicht erlaubt.
	return text(s).replace(/[,;<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Namen der Labels für einen Kunden: Sheet-Feld "label_<schlüssel>", sonst Vorgabe. Doppelte Namen → Vorgabe. */
function namen(cfg) {
	const c = cfg || {};
	const n = {};
	const benutzt = new Set();
	for (const [k, [vorgabe]] of Object.entries(LABELS)) {
		let w = sauber(c[`label_${k}`]) || vorgabe;
		if (benutzt.has(w.toLowerCase())) w = vorgabe;
		benutzt.add(w.toLowerCase());
		n[k] = w;
	}
	return n;
}

/** Alle Agenten-Labels (Name + Farbe), z. B. zum Anlegen im Postfach. */
function alle(cfg) {
	const n = namen(cfg);
	return Object.keys(LABELS).map((k) => ({ schluessel: k, displayName: n[k], color: LABELS[k][1] }));
}

/** Welche Agenten-Labels fehlen in der Kategorienliste des Postfachs (masterCategories)? */
function fehlende(cfg, vorhanden) {
	const da = new Set((Array.isArray(vorhanden) ? vorhanden : []).map((x) => text(x && x.displayName).trim().toLowerCase()));
	return alle(cfg).filter((l) => !da.has(l.displayName.toLowerCase())).map(({ displayName, color }) => ({ displayName, color }));
}

/**
 * Neue Kategorienliste einer Mail: eigene Labels des Betriebs bleiben, alle Agenten-Labels (auch alte Namen-Vorgaben)
 * werden durch die neuen ersetzt (höchstens zwei).
 * @param bisher bisherige categories der Mail
 * @param schluessel Label-Schlüssel, z. B. ['anfrage_vollstaendig', 'dringend']
 */
function kategorien(cfg, bisher, schluessel) {
	const n = namen(cfg);
	const agent = new Set([...Object.values(n), ...Object.values(LABELS).map(([v]) => v)].map((x) => x.toLowerCase()));
	const eigene = (Array.isArray(bisher) ? bisher : []).map(text).filter((x) => x.trim() && !agent.has(x.trim().toLowerCase()));
	const neu = [...new Set((schluessel || []).filter((k) => n[k]).map((k) => n[k]))].slice(0, MAX_AGENT_LABELS);
	return [...new Set([...eigene, ...neu])];
}

/**
 * Labels einer Anfrage: Status (Rückfrage / vollständig) + ggf. Dringend.
 * Fremdes Gewerk wird wie „KI unsicher“ behandelt: kein Entwurf, immer auch „Bitte prüfen“ (Fremdes Gewerk + Bitte prüfen).
 */
function anfrage({ art, dringend, pruefen }) {
	if (pruefen) return ['pruefen'];
	if (art === 'fremdes_gewerk') return ['fremdes_gewerk', 'pruefen'];
	const status = art === 'rueckfrage' ? 'anfrage_rueckfrage' : 'anfrage_vollstaendig';
	return dringend ? [status, 'dringend'] : [status];
}

/** Label eines Angebots nach dem Stand im Nachfassen ('' = Label bleibt wie es ist). */
function angebot({ status, grund, nachgefasst }) {
	if (status === 'beantwortet') return 'angebot_beantwortet';
	if (status === 'beendet' && /unzustellbar/.test(text(grund))) return 'angebot_unzustellbar';
	if (nachgefasst) return 'angebot_nachgefasst';
	return '';
}

const ANFRAGE_LABELS = Object.freeze(['anfrage_rueckfrage', 'anfrage_vollstaendig', 'fremdes_gewerk', 'dringend', 'pruefen']);

/**
 * Ältere Mails im selben Verlauf: Anfrage-Labels des Agenten entfernen, damit der Verlauf in Outlook nur den aktuellen
 * Stand zeigt (z. B. nur noch „Anfrage – vollständig“ statt „vollständig“ + „Rückfrage“). Eigene Labels des Betriebs
 * und Angebots-Labels bleiben. Nur Mails, an denen sich etwas ändert.
 */
function verlaufZiele(cfg, mails, aktuellId) {
	const n = namen(cfg);
	const weg = new Set(ANFRAGE_LABELS.flatMap((k) => [n[k], LABELS[k][0]]).filter(Boolean).map((x) => x.trim().toLowerCase()));
	return (Array.isArray(mails) ? mails : [])
		.filter((m) => m && m.id && m.id !== aktuellId)
		.map((m) => {
			const vorher = (Array.isArray(m.categories) ? m.categories : []).map(text);
			const categories = vorher.filter((x) => x.trim() && !weg.has(x.trim().toLowerCase()));
			return { id: String(m.id), categories, geaendert: categories.length !== vorher.length };
		})
		.filter((z) => z.geaendert)
		.map(({ id, categories }) => ({ id, categories }));
}

module.exports = { LABELS, ANFRAGE_LABELS, MAX_AGENT_LABELS, namen, alle, fehlende, kategorien, anfrage, angebot, verlaufZiele };
