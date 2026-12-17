'use strict';
// Gemeinsame Hilfen für die Tests der IPS Angebotsüberwachung (Einzel-Workflow je Kunde).
// Führt die Code-Nodes aus dem gebauten JSON so aus, wie n8n sie ausführt ($input, $, DateTime, require),
// mit erfundenen Testdaten (example.com / firma.de), nie mit echten Adressen oder Kennungen.
const fs = require('node:fs');
const path = require('node:path');
const { DateTime } = require('luxon');

const ROOT = path.resolve(__dirname, '..', '..');
const DATEI = path.join(ROOT, 'workflows', 'IPS_Angebotsueberwachung.json');

function workflow() {
	return JSON.parse(fs.readFileSync(DATEI, 'utf8'));
}

function node(wf, name) {
	const n = wf.nodes.find((x) => x.name === name);
	if (!n) throw new Error(`Node "${name}" fehlt`);
	return n;
}

/** Gültige Test-Einstellungen (erfunden). */
const EINSTELLUNGEN = Object.freeze({
	kunde_name: 'Testkunde GmbH',
	kunde_id: 'test-kunde',
	postfach: 'Angebote@Firma.de',
	tage: 3,
	anzahl: 1,
	zeitzone: 'Europe/Berlin',
	geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' },
	sprache: 'de',
	anrede_stil: 'Sie',
	signatur: 'Mit freundlichen Grüßen\nIhr Team',
	aufbewahrung_tage: 30,
	teams: { team_id: '00000000-1111-2222-3333-444444444444', channel_id: '19:testkanal@thread.tacv2' },
	telegram_chat_id: '123456789',
	wochenbericht: true,
	vor_ablauf_tage: 2,
	grosse_angebote: { ab_betrag: 0, tage: 2 },
	kategorien: {
		offen: { name: 'Angebot offen', farbe: 'preset3' },
		nachgefasst: { name: 'Angebot nachgefasst', farbe: 'preset1' },
		beantwortet: { name: 'Angebot beantwortet', farbe: 'preset4' },
	},
});

/** Ersetzt den Kunden-Block im Node "Einstellungen" (so wie Tim ihn je Kunde ausfüllt). */
function mitEinstellungen(jsCode, werte) {
	const neu = `const EINSTELLUNGEN = ${JSON.stringify(werte)};\n// ===== Ende`;
	const ersetzt = jsCode.replace(/const EINSTELLUNGEN = \{[\s\S]*?\n\};\n\/\/ ===== Ende/, () => neu);
	if (ersetzt === jsCode) throw new Error('Kunden-Block im Node "Einstellungen" nicht gefunden');
	return ersetzt;
}

function nodeRef(daten) {
	return (name) => {
		if (!(name in daten)) return { isExecuted: false, first: () => { throw new Error(`$('${name}') nicht ausgeführt`); }, all: () => [] };
		const items = Array.isArray(daten[name]) ? daten[name] : [daten[name]];
		return { isExecuted: true, first: () => ({ json: items[0] }), all: () => items.map((json) => ({ json })) };
	};
}

/**
 * Führt einen Code-Node aus.
 * @param name      Node-Name
 * @param input     Items für $input (Objekte oder Liste)
 * @param daten     Ausgaben anderer Nodes für $('Name') (Objekt oder Liste von Objekten)
 * @param jsCode    optional abweichender Code (z. B. mit ausgefüllten Einstellungen)
 */
async function code(wf, name, input, daten = {}, jsCode, speicher = {}) {
	const n = node(wf, name);
	const items = (Array.isArray(input) ? input : [input]).filter((x) => x !== undefined).map((json) => ({ json }));
	const $input = { first: () => items[0] || { json: {} }, all: () => items };
	const fn = new Function('$input', '$', '$workflow', 'DateTime', 'require', '$getWorkflowStaticData', '$execution', `return (async () => {\n${jsCode || n.parameters.jsCode}\n})();`);
	const out = await fn($input, nodeRef(daten), { id: 'test-workflow' }, DateTime, require, () => speicher, { id: '1', resumeUrl: 'https://test.app.n8n.cloud/webhook-waiting/1' });
	return out.map((i) => i.json);
}

/** Node "Einstellungen" mit Test-Werten ausführen. */
async function einstellungen(wf, { werte = EINSTELLUNGEN, daten = {}, input = [] } = {}) {
	const jsCode = mitEinstellungen(node(wf, 'Einstellungen').parameters.jsCode, werte);
	return code(wf, 'Einstellungen', input, daten, jsCode);
}

/** cfg so, wie "Einstellungen" sie an die anderen Nodes weitergibt. */
function cfg(werte = EINSTELLUNGEN) {
	return { ...werte, postfach: werte.postfach.toLowerCase(), ki_hinweistext: '', angebote: { aktiv: true, tage: werte.tage, anzahl: werte.anzahl } };
}

/** Ausgabe von "Einstellungen" für $('Einstellungen'). */
function einst(jetzt = '2026-12-17T10:00:00.000Z', werte = EINSTELLUNGEN) {
	return { weg: 'nachfassen', cfg: cfg(werte), jetzt };
}

/** Eine gemerkte Zeile aus ips_angebote (erfundene Daten). */
function zeile(extra = {}) {
	return {
		id: 7,
		angebot_id: 'A-11111111-2222-3333-4444-555555555555',
		kunde_id: 'test-kunde',
		vorgangs_id: '',
		conversation_id: 'conv-1',
		angebot_message_id: '<angebot-1@firma.de>',
		empfaenger: JSON.stringify({ an: [{ adresse: 'max@example.com', name: 'Max Muster' }], cc: [{ adresse: 'einkauf@example.com', name: '' }] }),
		betreff: 'Angebot Transport Köln – Bonn',
		gesendet_am: '2026-12-14T09:00:00.000Z',
		faellig_am: '2026-12-17T09:00:00.000Z',
		nachfass_nr: 0,
		status: 'offen',
		entwurf_id: '',
		grund: '',
		...extra,
	};
}

/** Graph-Antwort (fullResponse) mit Mails. */
function graphAntwort(value, statusCode = 200) {
	return { statusCode, body: { value } };
}

function mailVon(adresse, receivedDateTime, extra = {}) {
	return { from: { emailAddress: { address: adresse } }, receivedDateTime, isDraft: false, ...extra };
}

module.exports = { ROOT, DATEI, workflow, node, code, einstellungen, mitEinstellungen, cfg, einst, zeile, graphAntwort, mailVon, EINSTELLUNGEN };
