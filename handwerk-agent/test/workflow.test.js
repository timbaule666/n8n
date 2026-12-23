'use strict';
// Tests: Workflows "Handwerk-Agent – Vorlage" und "Handwerk-Agent – Fehleralarm" (Aufbau + Code-Nodes ausgeführt
// wie in n8n mit $input, $, $getWorkflowStaticData). Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/config');
const v = require('../src/vorlage');
const a = require('../src/agent');
const vorlage = require('../workflows-src/agent');
const alarmWf = require('../workflows-src/fehleralarm');
const { pruefeWorkflow } = require('../tools/validate');

const WF = vorlage().json();
const AL = alarmWf().json();
const JETZT = '2026-12-17T09:00:00.000Z';
const SHEET_ID = 'TestSheet_0123456789abcdefghij';
const spalte = (z) => z.map((x) => [x]);
const KUNDE = { kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', gewerk: 'SHK', postfach: 'angebote@mueller-shk.example' };
const sheet = (kunde = KUNDE, status = 200) => ({ statusCode: status, body: status === 200 ? { valueRanges: [{ values: spalte(v.REGELN) }, { values: spalte(v.kundeZeilen(kunde)) }] } : { error: {} } });
const CFG = a.kundeLaden(c.laden(spalte(v.REGELN), spalte(v.kundeZeilen(KUNDE))), 'mueller-shk').cfg;
const KL = { aufgabe: 'mails', cfg: CFG, jetzt: JETZT, seit: '2026-12-17T08:45:00.000Z', modell: 'gpt-4o-mini' };

const node = (wf, n) => {
	const x = wf.nodes.find((y) => y.name === n);
	if (!x) throw new Error(`Node "${n}" fehlt`);
	return x;
};
const ziele = (wf, von, ausgang) => ((wf.connections[von] || { main: [] }).main[ausgang] || []).map((z) => z.node);

function lauf(wf, name, { input = [], daten = {}, speicher = {}, code } = {}) {
	const items = input.map((json) => ({ json }));
	const $input = { first: () => items[0] || { json: {} }, all: () => items };
	const liste = (x) => (Array.isArray(x) ? x : [x]);
	const $ = (n) => (n in daten
		? { isExecuted: true, first: () => ({ json: liste(daten[n])[0] }), all: () => liste(daten[n]).map((json) => ({ json })) }
		: { isExecuted: false, first: () => { throw new Error(`${n} nicht ausgeführt`); }, all: () => [] });
	const fn = new Function('$input', '$', '$getWorkflowStaticData', 'require', `return (async () => {\n${code || node(wf, name).parameters.jsCode}\n})();`);
	return fn($input, $, () => speicher, require).then((o) => o.map((i) => i.json));
}
const ausgefuellt = (wf) => node(wf, 'Einstellungen').parameters.jsCode.replace("'<kunde-id>'", "'mueller-shk'").replace("'<sheet-id>'", `'${SHEET_ID}'`).replace("'<chat-id>'", "'123456789'");

// ================================================================ Aufbau
test('Vorlage: gültig (Validator), Name, Zeitpläne alle 10 Minuten und stündlich 6–19 Uhr', () => {
	assert.deepEqual(pruefeWorkflow(WF), []);
	assert.deepEqual(pruefeWorkflow(AL), []);
	assert.equal(WF.name, 'Handwerk-Agent – Vorlage');
	assert.deepEqual(node(WF, 'Alle 10 Minuten').parameters.rule.interval[0], { field: 'minutes', minutesInterval: 10 });
	assert.equal(node(WF, 'Stündlich').parameters.rule.interval[0].expression, '15 6-19 * * *');
	assert.deepEqual(ziele(WF, 'Alle 10 Minuten', 0), ['Einstellungen']);
	assert.deepEqual(ziele(WF, 'Stündlich', 0), ['Einstellungen']);
	assert.equal(WF.settings.timezone, 'Europe/Berlin');
	assert.equal(WF.settings.saveDataSuccessExecution, 'none');
});
test('Vorlage: kein Startpunkt-Aufruf, kein Teams, kein Senden, kein Webhook', () => {
	const typen = new Set(WF.nodes.map((n) => n.type));
	for (const t of ['n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.executeWorkflow', 'n8n-nodes-base.microsoftTeams', 'n8n-nodes-base.webhook', 'n8n-nodes-base.telegram']) assert.ok(!typen.has(t), t);
	const text = JSON.stringify(WF);
	assert.doesNotMatch(text, /microsoftTeamsOAuth2Api|\/teams\/|sendMail|\/send"/);
});
test('Vorlage: je Kunde nur kunde_id im Node "Einstellungen"; keine echten IDs im Repo', () => {
	const e = node(WF, 'Einstellungen').parameters.jsCode;
	assert.match(e, /kunde_id: '<kunde-id>'/);
	assert.match(e, /sheet_id: '<sheet-id>'/);
	const text = JSON.stringify(WF) + JSON.stringify(AL);
	assert.doesNotMatch(text, /1HTpmnVq|8961899217|tb-agenttest|timbaule/);
});
test('Vorlage: Zugänge nur über Credentials (Outlook, OpenAI, Google Sheets), KI ohne Tools', () => {
	const http = WF.nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest');
	const arten = new Set(http.map((n) => n.parameters.nodeCredentialType));
	assert.deepEqual([...arten].sort(), ['googleSheetsOAuth2Api', 'microsoftOutlookOAuth2Api', 'openAiApi']);
	assert.equal(node(WF, 'KI fragen').parameters.nodeCredentialType, 'openAiApi');
	assert.equal(node(WF, 'Config lesen').parameters.nodeCredentialType, 'googleSheetsOAuth2Api');
	for (const n of http.filter((x) => x.parameters.url.includes('graph.microsoft.com'))) assert.equal(n.parameters.nodeCredentialType, 'microsoftOutlookOAuth2Api', n.name);
	assert.ok(!WF.nodes.some((n) => n.type.includes('langchain')));
});
test('Vorlage: Weiche nach Aufgabe (mails / nachfassen)', () => {
	assert.deepEqual(ziele(WF, 'Einstellungen', 0), ['Config lesen']);
	assert.deepEqual(ziele(WF, 'Config lesen', 0), ['Kunde laden']);
	assert.deepEqual(ziele(WF, 'Kunde laden', 0), ['Was ist zu tun?']);
	assert.deepEqual(ziele(WF, 'Was ist zu tun?', 0), ['Posteingang lesen']);
	assert.deepEqual(ziele(WF, 'Was ist zu tun?', 1), ['Alte Vorgänge löschen', 'Labels lesen']);
	assert.deepEqual(ziele(WF, 'Labels lesen', 0), ['Fehlende Labels']);
	assert.deepEqual(ziele(WF, 'Fehlende Labels', 0), ['Label anlegen']);
	assert.deepEqual(ziele(WF, 'Label anlegen', 0), []);
});
test('Vorlage: Mail-Schleife kehrt auf jedem Weg zurück, Zeitpunkt erst am Ende', () => {
	assert.deepEqual(ziele(WF, 'Je Mail', 0), ['Zeitpunkt merken']);
	assert.deepEqual(ziele(WF, 'Je Mail', 1), ['Anfrage oder Angebot?']);
	assert.deepEqual(ziele(WF, 'Anfrage oder Angebot?', 0), ['Angebot merken']);
	assert.deepEqual(ziele(WF, 'Anfrage oder Angebot?', 1), ['KI-Auftrag bauen']);
	assert.deepEqual(ziele(WF, 'Anfrage oder Angebot?', 2), ['Je Mail']);
	assert.deepEqual(ziele(WF, 'Angebot merken', 0), ['Angebot-Label']);
	assert.deepEqual(ziele(WF, 'Angebot-Label', 0), ['Angebot markieren']);
	assert.deepEqual(ziele(WF, 'Angebot markieren', 0), ['Je Mail']);
	assert.deepEqual(ziele(WF, 'Anfrage?', 0), ['Antwort-Entwurf anlegen']);
	assert.deepEqual(ziele(WF, 'Anfrage?', 1), ['Anfrage markieren']);
	assert.deepEqual(ziele(WF, 'Anfrage?', 2), ['Je Mail']);
	assert.deepEqual(ziele(WF, 'Anfrage (Daten)', 0), ['Anfrage markieren']);
	assert.deepEqual(ziele(WF, 'Anfrage markieren', 0), ['Anfrage (Zeile)']);
	assert.deepEqual(ziele(WF, 'Anfrage (Zeile)', 0), ['Anfrage speichern']);
	assert.deepEqual(ziele(WF, 'Anfrage speichern', 0), ['Verlauf-Labels lesen']);
	assert.deepEqual(ziele(WF, 'Verlauf-Labels lesen', 0), ['Verlauf-Labels Ziele']);
	assert.deepEqual(ziele(WF, 'Verlauf-Labels Ziele', 0), ['Verlauf-Labels setzen']);
	assert.deepEqual(ziele(WF, 'Verlauf-Labels setzen', 0), ['Je Mail']);
	assert.equal(node(WF, 'Anfrage oder Angebot?').parameters.options.fallbackOutput, 'extra');
});
test('Vorlage: Verlauf-Labels – nur der eigene Verlauf, einmal je Mail, Fehler brechen nicht ab', () => {
	const l = node(WF, 'Verlauf-Labels lesen');
	assert.equal(l.parameters.method, 'GET');
	assert.equal(l.executeOnce, true);
	assert.equal(l.parameters.options.response.response.neverError, true);
	const f = l.parameters.queryParameters.parameters.find((x) => x.name === '$filter').value;
	assert.match(f, /conversationId eq/);
	assert.match(f, /\$\('Je Mail'\)\.first\(\)\.json\.mail\.conversationId/);
	assert.match(f, /replace\(\/'\/g/);
	const z = node(WF, 'Verlauf-Labels Ziele').parameters.jsCode;
	assert.match(z, /labels\.verlaufZiele\(/);
	assert.match(z, /id: '', categories: \[\]/);
	const p = node(WF, 'Verlauf-Labels setzen');
	assert.equal(p.parameters.method, 'PATCH');
	assert.match(p.parameters.url, /keine-mail/);
	assert.equal(p.parameters.options.response.response.neverError, true);
});
test('Vorlage: Nachfass-Schleife kehrt auf jedem Weg zurück', () => {
	assert.deepEqual(ziele(WF, 'Je Angebot', 1), ['Antwortsuche vorbereiten']);
	assert.deepEqual(ziele(WF, 'Antwort gekommen?', 0), ['Änderung (Daten)']);
	assert.deepEqual(ziele(WF, 'Antwort gekommen?', 1), ['Nachfass-Text bauen']);
	assert.deepEqual(ziele(WF, 'Antwort gekommen?', 2), ['Bestätigung bauen']);
	assert.deepEqual(ziele(WF, 'Antwort gekommen?', 3), ['Änderung (Daten)']);
	assert.deepEqual(ziele(WF, 'Nachfassen (Daten)', 0), ['Änderung (Daten)']);
	assert.deepEqual(ziele(WF, 'Bestätigung bauen', 0), ['Bestätigung anlegen']);
	assert.deepEqual(ziele(WF, 'Bestätigung anlegen', 0), ['Bestätigung befüllen']);
	assert.deepEqual(ziele(WF, 'Bestätigung befüllen', 0), ['Bestätigung (Daten)']);
	assert.deepEqual(ziele(WF, 'Bestätigung (Daten)', 0), ['Änderung (Daten)']);
	assert.deepEqual(ziele(WF, 'Vorgang aktualisieren', 0), ['Angebot-Label wählen']);
	assert.deepEqual(ziele(WF, 'Angebot-Label wählen', 0), ['Label setzen?']);
	assert.deepEqual(ziele(WF, 'Label setzen?', 0), ['Angebot-Mail für Label suchen']);
	assert.deepEqual(ziele(WF, 'Label setzen?', 1), ['Je Angebot']);
	assert.deepEqual(ziele(WF, 'Angebot-Mail für Label suchen', 0), ['Label-Ziele']);
	assert.deepEqual(ziele(WF, 'Label-Ziele', 0), ['Angebot-Label setzen']);
	assert.deepEqual(ziele(WF, 'Angebot-Label setzen', 0), ['Je Angebot']);
});
test('Vorlage: Data Table hb_vorgaenge, immer mit kunde_id', () => {
	for (const n of WF.nodes.filter((x) => x.type === 'n8n-nodes-base.dataTable')) {
		assert.equal(n.parameters.dataTableId.value, 'hb_vorgaenge', n.name);
		if (n.parameters.operation !== 'insert') assert.ok(n.parameters.filters.conditions.some((x) => x.keyName === 'kunde_id'), n.name);
	}
});
test('Vorlage: Entwürfe tragen die eigene Mail-Eigenschaft (nie als Angebot/Anfrage zählen)', () => {
	assert.match(node(WF, 'Antwort-Entwurf befüllen').parameters.jsonBody, /HB-Vorgang-ID/);
	assert.match(node(WF, 'Nachfass-Entwurf befüllen').parameters.jsonBody, /HB-Vorgang-ID/);
	assert.match(node(WF, 'Gesendete lesen').parameters.queryParameters.parameters.find((p) => p.name === '$expand').value, /HB-Vorgang-ID/);
});
test('Fehleralarm: Error Trigger → Einstellungen → Config lesen → Meldung bauen → Telegram; Sheet-Fehler stoppt nicht', () => {
	assert.equal(AL.name, 'Handwerk-Agent – Fehleralarm');
	assert.deepEqual(ziele(AL, 'Bei Fehler', 0), ['Einstellungen']);
	assert.deepEqual(ziele(AL, 'Einstellungen', 0), ['Config lesen']);
	assert.deepEqual(ziele(AL, 'Config lesen', 0), ['Meldung bauen']);
	assert.deepEqual(ziele(AL, 'Meldung bauen', 0), ['Telegram senden']);
	assert.equal(node(AL, 'Config lesen').onError, 'continueRegularOutput');
	assert.equal(node(AL, 'Telegram senden').parameters.additionalFields.appendAttribution, false);
});

// ================================================================ Code-Nodes der Vorlage
test('Einstellungen: Platzhalter → Fehler; ausgefüllt → Aufgabe je Zeitplan', async () => {
	await assert.rejects(lauf(WF, 'Einstellungen'), /unvollständig: kunde_id, sheet_id/);
	const [m] = await lauf(WF, 'Einstellungen', { code: ausgefuellt(WF), daten: { 'Alle 10 Minuten': {} } });
	assert.equal(m.aufgabe, 'mails');
	assert.equal(m.kunde_id, 'mueller-shk');
	assert.equal(m.sheet_id, SHEET_ID);
	assert.equal(m.modell, 'gpt-4o-mini');
	const [n] = await lauf(WF, 'Einstellungen', { code: ausgefuellt(WF), daten: { 'Stündlich': {} } });
	assert.equal(n.aufgabe, 'nachfassen');
});
const EIN = { aufgabe: 'mails', kunde_id: 'mueller-shk', sheet_id: SHEET_ID, modell: 'gpt-4o-mini', jetzt: JETZT };
test('Kunde laden: Sheet ok → cfg, seit aus dem Speicher der Kopie', async () => {
	const [k] = await lauf(WF, 'Kunde laden', { input: [sheet()], daten: { Einstellungen: EIN }, speicher: { hb_seit: Date.parse('2026-12-17T08:49:00Z') } });
	assert.equal(k.aufgabe, 'mails');
	assert.equal(k.cfg.firmenname, 'Müller SHK GmbH');
	assert.equal(k.seit, '2026-12-17T08:49:00.000Z');
	assert.equal(k.modell, 'gpt-4o-mini');
});
test('Kunde laden: Aktiv: nein → keine Ausgabe (Lauf endet still)', async () => {
	assert.deepEqual(await lauf(WF, 'Kunde laden', { input: [sheet({ ...KUNDE, aktiv: false })], daten: { Einstellungen: EIN } }), []);
});
test('Kunde laden: Sheet nicht lesbar / Kunde fehlt / unvollständig → Fehler (Alarm)', async () => {
	await assert.rejects(lauf(WF, 'Kunde laden', { input: [sheet(KUNDE, 403)], daten: { Einstellungen: EIN } }), /Config-Sheet nicht lesbar \(HTTP 403\) – Google-Sheets-Zugang/);
	await assert.rejects(lauf(WF, 'Kunde laden', { input: [{}], daten: { Einstellungen: EIN } }), /keine Antwort/);
	await assert.rejects(lauf(WF, 'Kunde laden', { input: [sheet({ ...KUNDE, kunde_id: 'anderer' })], daten: { Einstellungen: EIN } }), /nicht im Config-Sheet/);
	await assert.rejects(lauf(WF, 'Kunde laden', { input: [sheet({ ...KUNDE, postfach: 'x' })], daten: { Einstellungen: EIN } }), /unvollständig/);
});

const von = (adresse, name = '') => ({ emailAddress: { address: adresse, name } });
let nr = 0;
const mail = (x = {}) => ({ id: `AAMkAD${'x'.repeat(30)}${++nr}`, internetMessageId: `<m${nr}@kunde.example>`, conversationId: `conv-${nr}`, subject: 'Anfrage Heizungstausch', from: von('max.kunde@kunde.example', 'Max Kunde'), toRecipients: [von('angebote@mueller-shk.example')], receivedDateTime: '2026-12-17T08:55:00Z', isDraft: false, body: { contentType: 'text', content: 'Hallo, bitte um ein Angebot für einen neuen Gaskessel.' }, ...x });
const gesendetMail = (x = {}) => ({ id: `AAMkAG${'y'.repeat(30)}${++nr}`, internetMessageId: `<s${nr}@mueller-shk.example>`, conversationId: `sconv-${nr}`, subject: 'Ihr Angebot Nr. 2026-117', toRecipients: [von('kunde@firma.example', 'Erika Muster')], ccRecipients: [], sentDateTime: '2026-12-14T10:00:00Z', isDraft: false, uniqueBody: { content: 'Angebot gültig bis 31.12.2026, Gesamt 4.800,00 €' }, attachments: [], ...x });

test('Mails einordnen: Angebotszeile mit Frist und Anfrage als typ "mail"', async () => {
	const m = mail();
	const o = await lauf(WF, 'Mails einordnen', { daten: { 'Kunde laden': KL, 'Posteingang lesen': { value: [m] }, 'Gesendete lesen': { value: [gesendetMail()] } } });
	assert.equal(o.length, 2);
	assert.equal(o[0].typ, 'angebot');
	assert.equal(o[0].kunde_id, 'mueller-shk');
	assert.equal(o[0].faellig_am, '2026-12-17T10:00:00.000Z'); // Mo 10 Uhr + 3 Werktage
	assert.equal(o[0].betrag, 4800);
	assert.equal(o[0].gueltig_bis, '2026-12-31');
	assert.ok(!('entwurf_id' in o[0]));
	assert.equal(o[1].typ, 'mail');
	assert.equal(o[1].mail.id, m.id);
});
test('Mails einordnen: nichts Neues → ein leeres Item (Schleife endet, Zeitpunkt wird gemerkt)', async () => {
	assert.deepEqual(await lauf(WF, 'Mails einordnen', { daten: { 'Kunde laden': KL, 'Posteingang lesen': {}, 'Gesendete lesen': {} } }), [{ typ: 'leer' }]);
});
test('Zeitpunkt merken: speichert Start des Laufs minus 1 Minute', async () => {
	const s = {};
	assert.deepEqual(await lauf(WF, 'Zeitpunkt merken', { daten: { 'Kunde laden': KL }, speicher: s }), [{ fertig: true }]);
	assert.equal(s.hb_seit, Date.parse('2026-12-17T08:59:00Z'));
});

const kiAntwort = (inhalt) => ({ statusCode: 200, body: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(inhalt) } }] } });
const OK = { ist_anfrage: true, grund: 'Angebot erbeten', zusammenfassung: 'Neuer Gaskessel.', dringend: false, name: 'Max Kunde', angaben: [{ name: 'Art der Arbeiten', wert: 'Heizungstausch' }], einleitung: 'Vielen Dank für Ihre Anfrage zum Heizungstausch.' };
const ENTWURF_ID = 'AAMkADtest' + 'Q'.repeat(40) + '=';

test('KI-Auftrag bauen und KI-Antwort prüfen', async () => {
	const m = mail();
	const [b] = await lauf(WF, 'KI-Auftrag bauen', { daten: { 'Kunde laden': KL, 'Je Mail': { mail: m, vorher: null } } });
	assert.equal(b.body.model, 'gpt-4o-mini');
	assert.equal(b.body.tools, undefined);
	const [p] = await lauf(WF, 'KI-Antwort prüfen', { input: [kiAntwort(OK)], daten: { 'Kunde laden': KL, 'Je Mail': { mail: m, vorher: null } } });
	assert.equal(p.anfrage, true);
	assert.equal(p.e.art, 'rueckfrage');
	assert.match(p.e.html, /Guten Tag Max Kunde/);
	assert.match(p.vorgang_id, /^V-[0-9a-f-]{36}$/);
	assert.equal(p.weg, 'entwurf');
	assert.deepEqual(p.labels, ['Anfrage – Rückfrage']);
	assert.deepEqual((await lauf(WF, 'KI-Antwort prüfen', { input: [kiAntwort({ ...OK, ist_anfrage: false })], daten: { 'Kunde laden': KL, 'Je Mail': { mail: m } } }))[0], { anfrage: false, weg: 'nichts' });
	const [r] = await lauf(WF, 'KI-Antwort prüfen', { input: [kiAntwort(OK)], daten: { 'Kunde laden': KL, 'Je Mail': { mail: m, vorher: { vorgang_id: 'V-alt' } } } });
	assert.equal(r.vorgang_id, 'V-alt');
	await assert.rejects(lauf(WF, 'KI-Antwort prüfen', { input: [{ statusCode: 401 }], daten: { 'Kunde laden': KL, 'Je Mail': { mail: m } } }), /401/);
});
test('Anfrage (Daten): Zeile mit Entwurf-ID; Entwurf nicht angelegt/befüllt → Fehler (nächster Lauf versucht erneut)', async () => {
	const m = mail();
	const k = a.kiErgebnis(kiAntwort(OK), CFG);
	const p = { anfrage: true, weg: 'entwurf', ki: k, e: a.entwurf({ cfg: CFG, ki: k }), vorgang_id: 'V-1' };
	const d = { 'Kunde laden': KL, 'Je Mail': { mail: m, vorher: null }, 'KI-Antwort prüfen': p, 'Antwort-Entwurf anlegen': { statusCode: 201, body: { id: ENTWURF_ID } } };
	const [z] = await lauf(WF, 'Anfrage (Daten)', { input: [{ statusCode: 200 }], daten: d });
	assert.equal(z.entwurf_id, ENTWURF_ID);
	assert.equal(z.status, 'rueckfrage');
	assert.equal(z.kunde_id, 'mueller-shk');
	assert.equal(z.vorgang_id, 'V-1');
	assert.ok(!('erledigt_am' in z) && !('faellig_am' in z));
	await assert.rejects(lauf(WF, 'Anfrage (Daten)', { input: [{ statusCode: 404 }], daten: d }), /nicht befüllt werden \(HTTP 404\)/);
	await assert.rejects(lauf(WF, 'Anfrage (Daten)', { input: [{ statusCode: 200 }], daten: { ...d, 'Antwort-Entwurf anlegen': { statusCode: 403 } } }), /nicht angelegt werden \(HTTP 403\)/);
});

const ZEILE = { id: 5, vorgang_id: 'V-a', kunde_id: 'mueller-shk', typ: 'angebot', conversation_id: 'sconv-x', message_id: '<s1@mueller-shk.example>', empfaenger: JSON.stringify({ an: [{ adresse: 'kunde@firma.example', name: 'Erika Muster' }], cc: [] }), betreff: 'Ihr Angebot Nr. 2026-117', gesendet_am: '2026-12-14T10:00:00.000Z', faellig_am: '2026-12-17T10:00:00.000Z', nachfass_nr: 0, status: 'offen', gueltig_bis: '2026-12-31', betrag: 4800 };
const NF = { ...KL, aufgabe: 'nachfassen', jetzt: '2026-12-17T11:00:00.000Z' };
const leer = { statusCode: 200, body: { value: [] } };

test('Antwortsuche vorbereiten: Filter aus der Zeile', async () => {
	const [f] = await lauf(WF, 'Antwortsuche vorbereiten', { daten: { 'Je Angebot': ZEILE } });
	assert.equal(f.filter_verlauf, "conversationId eq 'sconv-x'");
	assert.match(f.filter_absender, /^receivedDateTime ge 2026-12-14T10:00:00.000Z and \(from\/emailAddress\/address eq 'kunde@firma.example'\)$/);
	assert.deepEqual(f.empfaenger, ['kunde@firma.example']);
});
const entscheide = (verlauf, extra = {}) => lauf(WF, 'Entscheiden', { input: [extra.antworten || leer], daten: { 'Kunde laden': NF, 'Je Angebot': extra.zeile || ZEILE, 'Verlauf lesen': verlauf, 'Antwortsuche vorbereiten': { empfaenger: ['kunde@firma.example'] } } });
test('Entscheiden: keine Antwort → nachfassen (Runde 1)', async () => {
	assert.deepEqual((await entscheide(leer))[0], { weg: 'nachfassen', nr: 1 });
});
test('Entscheiden: Antwort von extern → speichern (beantwortet)', async () => {
	const [d] = await entscheide({ statusCode: 200, body: { value: [{ from: von('kunde@firma.example'), receivedDateTime: '2026-12-15T09:00:00Z', subject: 'AW: Ihr Angebot', bodyPreview: 'passt' }] } });
	assert.equal(d.weg, 'speichern');
	assert.equal(d.aenderung.status, 'beantwortet');
	assert.match(d.aenderung.grund, /^antwort über verlauf/);
});
test('Entscheiden: Antwort vor der Frist → sofort beantwortet (kein Warten bis zum Nachfass-Tag)', async () => {
	const frueh = { ...ZEILE, faellig_am: '2026-12-22T10:00:00.000Z' };
	const [d] = await entscheide({ statusCode: 200, body: { value: [{ from: von('kunde@firma.example'), receivedDateTime: '2026-12-15T09:00:00Z', subject: 'AW: Ihr Angebot', bodyPreview: 'passt so' }] } }, { zeile: frueh });
	assert.equal(d.weg, 'speichern');
	assert.equal(d.aenderung.status, 'beantwortet');
});
test('Entscheiden: vor der Frist ohne Antwort → kein Nachfassen', async () => {
	const frueh = { ...ZEILE, faellig_am: '2026-12-22T10:00:00.000Z' };
	assert.deepEqual((await entscheide(leer, { zeile: frueh }))[0], { weg: 'nichts', grund: 'nicht_faellig' });
	// Nur Abwesenheitsnotiz vor der Frist: zählt nicht als Antwort.
	const auto = { statusCode: 200, body: { value: [{ from: von('kunde@firma.example'), receivedDateTime: '2026-12-14T10:02:00Z', subject: 'Automatische Antwort: Ihr Angebot', bodyPreview: 'Ich bin im Urlaub' }] } };
	assert.deepEqual((await entscheide(auto, { zeile: frueh }))[0], { weg: 'nichts', grund: 'nicht_faellig' });
});
test('Entscheiden: Unzustellbar → speichern (beendet); Verlauf nicht lesbar → nichts', async () => {
	const [u] = await entscheide({ statusCode: 200, body: { value: [{ from: von('MAILER-DAEMON@mx.example'), receivedDateTime: '2026-12-14T10:05:00Z', subject: 'Unzustellbar: Ihr Angebot', bodyPreview: 'Delivery failed' }] } });
	assert.equal(u.weg, 'speichern');
	assert.equal(u.aenderung.status, 'beendet');
	assert.equal(u.aenderung.grund, 'unzustellbar');
	assert.deepEqual((await entscheide({ statusCode: 500 }))[0], { weg: 'nichts', grund: 'verlauf_nicht_lesbar' });
});
test('Nachfass-Text bauen: Nachfass-Satz aus dem Sheet, gültig-bis-Satz, Empfänger', async () => {
	const [t] = await lauf(WF, 'Nachfass-Text bauen', { daten: { 'Kunde laden': NF, 'Je Angebot': ZEILE, Entscheiden: { weg: 'nachfassen', nr: 1 } } });
	assert.match(t.html, /Erika Muster/);
	assert.match(t.html, /Fördermitteln/);
	assert.match(t.html, /31\.12\.2026/);
	assert.deepEqual(t.an, [{ emailAddress: { address: 'kunde@firma.example' } }]);
	assert.equal(t.filter, "internetMessageId eq '<s1@mueller-shk.example>'");
});
const nfDaten = (gesucht, angelegt, befuellt) => lauf(WF, 'Nachfassen (Daten)', { input: [befuellt], daten: { 'Kunde laden': NF, 'Je Angebot': ZEILE, 'Angebot-Mail suchen': gesucht, 'Nachfass-Entwurf anlegen': angelegt } });
test('Nachfassen (Daten): Entwurf angelegt → nachgefasst; Angebots-Mail weg → beendet; HTTP-Fehler → Fehler', async () => {
	const gefunden = { statusCode: 200, body: { value: [{ id: 'AAMkADangebot' }] } };
	const [n] = await nfDaten(gefunden, { statusCode: 201, body: { id: ENTWURF_ID } }, { statusCode: 200 });
	assert.equal(n.grund, 'nachgefasst');
	assert.equal(n.entwurf_id, ENTWURF_ID);
	assert.equal(n.nachfass_nr, 1);
	const [w] = await nfDaten(leer, { statusCode: 404 }, { statusCode: 404 });
	assert.equal(w.status, 'beendet');
	assert.equal(w.grund, 'angebots-mail nicht gefunden');
	await assert.rejects(nfDaten({ statusCode: 401 }, {}, {}), /Angebots-Mail suchen fehlgeschlagen \(HTTP 401\)/);
	await assert.rejects(nfDaten(gefunden, { statusCode: 500 }, {}), /Nachfass-Entwurf anlegen fehlgeschlagen \(HTTP 500\)/);
});
test('Änderung (Daten): je nach Weg dieser Runde, immer mit Prüfzeitpunkt', async () => {
	const d = (x) => ({ 'Kunde laden': NF, ...x });
	assert.deepEqual((await lauf(WF, 'Änderung (Daten)', { daten: d({ Entscheiden: { weg: 'speichern', aenderung: { faellig_am: 'x', grund: 'selbst nachgefasst' } } }) }))[0], { faellig_am: 'x', grund: 'selbst nachgefasst', geprueft_am: NF.jetzt });
	assert.deepEqual((await lauf(WF, 'Änderung (Daten)', { daten: d({ Entscheiden: { weg: 'nachfassen', nr: 1 }, 'Nachfassen (Daten)': { grund: 'nachgefasst' } }) }))[0], { grund: 'nachgefasst', geprueft_am: NF.jetzt });
	assert.deepEqual((await lauf(WF, 'Änderung (Daten)', { daten: d({ Entscheiden: { weg: 'nichts', grund: 'nicht_faellig' } }) }))[0], { geprueft_am: NF.jetzt });
});
test('Antwort gekommen?: auch „nichts“ (noch nicht fällig) führt zum Speichern des Prüfzeitpunkts', () => {
	assert.deepEqual(ziele(WF, 'Antwort gekommen?', 3), ['Änderung (Daten)']);
});
test('Antwortsuche: alle Lese-Nodes holen die Graph-ID (für den Bestätigungs-Entwurf)', () => {
	for (const n of ['Verlauf lesen', 'Antworten per Kopfzeile lesen', 'Betreff-Suche lesen', 'Empfänger-Antworten lesen']) {
		const sel = node(WF, n).parameters.queryParameters.parameters.find((x) => x.name === '$select').value;
		assert.match(sel, /^id,/, n);
	}
});
const KUNDEN_ANTWORT = { id: 'AAMkADantwort1', from: von('kunde@firma.example', 'Tim Gmail'), receivedDateTime: '2026-12-15T09:00:00Z', subject: 'AW: Ihr Angebot', bodyPreview: 'passt so' };
test('Antwort gekommen?: beantwortet → bestaetigen; sonst nach weg', () => {
	const sw = node(WF, 'Antwort gekommen?').parameters;
	const ausdruck = sw.rules.values[0].conditions.conditions[0].leftValue.replace(/^=\{\{|\}\}$/g, '');
	const weg = (json) => new Function('$json', `return (${ausdruck});`)(json);
	assert.equal(weg({ weg: 'speichern', aenderung: { status: 'beantwortet' } }), 'bestaetigen');
	assert.equal(weg({ weg: 'speichern', aenderung: { status: 'beendet', grund: 'unzustellbar' } }), 'speichern');
	assert.equal(weg({ weg: 'speichern', aenderung: { faellig_am: 'x' } }), 'speichern');
	assert.equal(weg({ weg: 'nachfassen', nr: 1 }), 'nachfassen');
	assert.equal(weg({ weg: 'nichts' }), 'nichts');
	assert.deepEqual(sw.rules.values.map((r) => r.outputKey), ['speichern', 'nachfassen', 'bestaetigen']);
	assert.ok(sw.rules.values.every((r) => r.conditions.conditions[0].leftValue === sw.rules.values[0].conditions.conditions[0].leftValue));
});
const BST = { 'Kunde laden': NF, 'Je Angebot': ZEILE, Entscheiden: { weg: 'speichern', aenderung: { status: 'beantwortet' } } };
test('Bestätigung bauen: Kundenantwort aus den Quellen, Anrede mit dem Namen aus dem Angebot, Dank, Signatur', async () => {
	const [t] = await lauf(WF, 'Bestätigung bauen', { daten: { ...BST, 'Verlauf lesen': { statusCode: 200, body: { value: [KUNDEN_ANTWORT] } } } });
	assert.equal(t.antwort_id, 'AAMkADantwort1');
	assert.match(t.html, /Guten Tag Erika Muster/);
	assert.doesNotMatch(t.html, /Tim Gmail/);
	assert.match(t.html, /vielen Dank für Ihre Rückmeldung zu unserem Angebot vom 14\.12\.2026/);
	assert.doesNotMatch(t.html, /€|Preis|Termin/);
	// Nur über die Empfänger-Suche gefunden: auch gut.
	const [e] = await lauf(WF, 'Bestätigung bauen', { daten: { ...BST, 'Verlauf lesen': leer, 'Empfänger-Antworten lesen': { statusCode: 200, body: { value: [KUNDEN_ANTWORT] } } } });
	assert.equal(e.antwort_id, 'AAMkADantwort1');
});
test('Bestätigung bauen: Betreff-Suche nur mit Absender aus dem Angebot; nichts gefunden → keine antwort_id', async () => {
	const fremd = { ...KUNDEN_ANTWORT, id: 'AAMkADfremd', from: von('jemand@anders.example') };
	const [f] = await lauf(WF, 'Bestätigung bauen', { daten: { ...BST, 'Verlauf lesen': leer, 'Betreff-Suche lesen': { statusCode: 200, body: { value: [fremd] } } } });
	assert.equal(f.antwort_id, '');
	const [b] = await lauf(WF, 'Bestätigung bauen', { daten: { ...BST, 'Verlauf lesen': { statusCode: 500 }, 'Betreff-Suche lesen': { statusCode: 200, body: { value: [fremd, KUNDEN_ANTWORT] } } } });
	assert.equal(b.antwort_id, 'AAMkADantwort1');
	const [n] = await lauf(WF, 'Bestätigung bauen', { daten: BST });
	assert.equal(n.antwort_id, '');
	assert.match(n.html, /Guten Tag Erika Muster/);
});
const bstDaten = (angelegt, befuellt, id = 'x') => lauf(WF, 'Bestätigung (Daten)', { input: [befuellt], daten: { Entscheiden: { weg: 'speichern', aenderung: { status: 'beantwortet', grund: 'antwort über verlauf', erledigt_am: NF.jetzt } }, 'Bestätigung bauen': { antwort_id: id }, 'Bestätigung anlegen': angelegt } });
test('Bestätigung (Daten): Entwurf angelegt → beantwortet mit entwurf_id; Antwort weg → beantwortet ohne Entwurf; HTTP-Fehler → Fehler', async () => {
	const [o] = await bstDaten({ statusCode: 201, body: { id: ENTWURF_ID } }, { statusCode: 200 });
	assert.equal(o.status, 'beantwortet');
	assert.equal(o.entwurf_id, ENTWURF_ID);
	assert.equal(o.art, 'bestaetigung');
	assert.equal(o.grund, 'antwort über verlauf, bestätigung als entwurf');
	const [w] = await bstDaten({ statusCode: 404 }, {});
	assert.equal(w.status, 'beantwortet');
	assert.equal(w.entwurf_id, undefined);
	assert.match(w.grund, /antwort-mail nicht gefunden/);
	const [k] = await bstDaten({ statusCode: 400 }, {}, '');
	assert.equal(k.status, 'beantwortet');
	assert.match(k.grund, /keine antwort-mail-id/);
	await assert.rejects(bstDaten({ statusCode: 500 }, {}), /Bestätigung anlegen fehlgeschlagen \(HTTP 500\)/);
	await assert.rejects(bstDaten({ statusCode: 201, body: { id: ENTWURF_ID } }, { statusCode: 400 }), /Bestätigung befüllen fehlgeschlagen \(HTTP 400\)/);
});
test('Änderung (Daten): beantwortet → Daten aus „Bestätigung (Daten)“; unzustellbar → Änderung aus Entscheiden', async () => {
	const [o] = await lauf(WF, 'Änderung (Daten)', { daten: { 'Kunde laden': NF, Entscheiden: { weg: 'speichern', aenderung: { status: 'beantwortet' } }, 'Bestätigung (Daten)': { status: 'beantwortet', entwurf_id: ENTWURF_ID } } });
	assert.deepEqual(o, { status: 'beantwortet', entwurf_id: ENTWURF_ID, geprueft_am: NF.jetzt });
	const [u] = await lauf(WF, 'Änderung (Daten)', { daten: { 'Kunde laden': NF, Entscheiden: { weg: 'speichern', aenderung: { status: 'beendet', grund: 'unzustellbar' } } } });
	assert.deepEqual(u, { status: 'beendet', grund: 'unzustellbar', geprueft_am: NF.jetzt });
});
test('Offene aufteilen: nur offene, fällige zuerst (älteste Frist), dann am längsten nicht geprüfte, höchstens 30', async () => {
	const faellig = [...Array(5)].map((_, i) => ({ ...ZEILE, id: i, faellig_am: `2026-12-1${5 - i}T00:00:00Z` }));
	const spaeter = [...Array(30)].map((_, i) => ({ ...ZEILE, id: 100 + i, faellig_am: '2026-12-22T00:00:00Z', geprueft_am: i < 3 ? '' : `2026-12-17T${String(i % 10).padStart(2, '0')}:00:00Z` }));
	const o = await lauf(WF, 'Offene aufteilen', { input: [...spaeter, ...faellig, { ...ZEILE, id: 99, status: 'beantwortet' }, {}], daten: { 'Kunde laden': NF } });
	assert.equal(o.length, 30);
	assert.deepEqual(o.slice(0, 5).map((z) => z.id), [4, 3, 2, 1, 0]);
	assert.deepEqual(o.slice(5, 8).map((z) => z.id).sort(), [100, 101, 102]);
	assert.ok(o.slice(8).every((z, i, l) => i === 0 || l[i - 1].geprueft_am <= z.geprueft_am));
	assert.ok(!o.some((z) => z.id === 99));
});
test('Offene Angebote lesen: alle offenen, nicht nur fällige', () => {
	const b = node(WF, 'Offene Angebote lesen').parameters.filters.conditions.map((x) => x.keyName);
	assert.deepEqual(b, ['kunde_id', 'typ', 'status']);
});

// ================================================================ Code-Nodes des Fehleralarms
const FEHLER = { execution: { id: '4711', url: 'https://test.app.n8n.cloud/workflow/w/executions/4711', error: { message: 'OpenAI: Fehler 500', node: { name: 'KI fragen' } } }, workflow: { id: 'WfMueller1234567', name: 'Handwerk-Agent – mueller-shk' } };
const ALE = { sheet_id: SHEET_ID, chat_id: '123456789', zone: 'Europe/Berlin', jetzt: JETZT };
test('Fehleralarm Einstellungen: Platzhalter → Fehler; ausgefüllt → chat_id', async () => {
	await assert.rejects(lauf(AL, 'Einstellungen'), /unvollständig: sheet_id, telegram_chat_id/);
	const [e] = await lauf(AL, 'Einstellungen', { code: ausgefuellt(AL) });
	assert.equal(e.chat_id, '123456789');
	assert.equal(e.sheet_id, SHEET_ID);
});
test('Meldung bauen: Firmenname oben; Sheet nicht lesbar → Workflow-Name; entprellt → nichts', async () => {
	const s = {};
	const [m] = await lauf(AL, 'Meldung bauen', { input: [sheet()], daten: { Einstellungen: ALE, 'Bei Fehler': FEHLER }, speicher: s });
	assert.equal(m.chat_id, '123456789');
	assert.match(m.text, /^🏢 Müller SHK GmbH\n⚠️ Handwerk-Agent \(mueller-shk\)/);
	assert.match(m.text, /Schritt: KI fragen/);
	assert.match(m.text, /Ausführung: 4711/);
	assert.deepEqual(await lauf(AL, 'Meldung bauen', { input: [sheet()], daten: { Einstellungen: ALE, 'Bei Fehler': FEHLER }, speicher: s }), []);
	const [o] = await lauf(AL, 'Meldung bauen', { input: [{ error: 'kaputt' }], daten: { Einstellungen: ALE, 'Bei Fehler': FEHLER } });
	assert.match(o.text, /^🏢 Handwerk-Agent – mueller-shk\n/);
	assert.match(o.text, /Config-Sheet war nicht lesbar/);
});

// ================================================================ Labels
const kiLauf = (inhalt, mailX = {}, extra = {}) => lauf(WF, 'KI-Antwort prüfen', { input: [inhalt], daten: { 'Kunde laden': KL, 'Je Mail': { mail: mail(mailX), vorher: null, ...extra } } });
test('KI-Antwort prüfen: Labels je Fall (höchstens 2), eigene Labels der Mail bleiben', async () => {
	const voll = { ...OK, angaben: OK.angaben.concat([{ name: 'Telefonnummer', wert: '0171 1234567' }, { name: 'Adresse', wert: 'Musterstr. 1' }]) };
	const pflicht = CFG.regeln.pflichtangabe.map((x) => ({ name: x.name, wert: 'angegeben' }));
	const [v] = await kiLauf(kiAntwort({ ...OK, angaben: pflicht }));
	assert.equal(v.weg, 'entwurf');
	assert.deepEqual(v.labels, ['Anfrage – vollständig']);
	const [d] = await kiLauf(kiAntwort({ ...OK, angaben: pflicht, dringend: true }), { categories: ['Privat', 'Anfrage – Rückfrage'] });
	assert.deepEqual(d.labels, ['Privat', 'Anfrage – vollständig', 'Dringend']);
	const [r] = await kiLauf(kiAntwort({ ...OK, dringend: true }));
	assert.deepEqual(r.labels, ['Anfrage – Rückfrage', 'Dringend']);
	void voll;
});
test('KI-Antwort prüfen: fremdes Gewerk → Fremdes Gewerk + Bitte prüfen, kein Entwurf; KI unsicher → „Bitte prüfen“', async () => {
	const [f] = await kiLauf(kiAntwort({ ...OK, dringend: true, fremdes_gewerk: true, passendes_gewerk: 'Elektro' }));
	assert.equal(f.weg, 'markieren');
	assert.equal(f.e.art, 'fremdes_gewerk');
	assert.equal(f.e.html, '');
	assert.equal(f.e.passendes_gewerk, 'Elektro');
	assert.deepEqual(f.labels, ['Fremdes Gewerk', 'Bitte prüfen']);
	const [u] = await kiLauf({ statusCode: 200, body: { choices: [{ message: { refusal: 'nein' } }] } });
	assert.equal(u.weg, 'markieren');
	assert.equal(u.e.art, 'pruefen');
	assert.deepEqual(u.labels, ['Bitte prüfen']);
});
test('Anfrage markieren: PATCH mit den Labels aus „KI-Antwort prüfen“ auf die Kundenmail', () => {
	const n = node(WF, 'Anfrage markieren').parameters;
	assert.equal(n.method, 'PATCH');
	assert.match(n.url, /messages\/\{\{ encodeURIComponent\(\$\('Je Mail'\)\.first\(\)\.json\.mail\.id\) \}\}$/);
	assert.match(n.jsonBody, /categories: \$\('KI-Antwort prüfen'\)\.first\(\)\.json\.labels/);
});
const zeileLauf = (p, patch, extra = {}) => lauf(WF, 'Anfrage (Zeile)', { input: [patch], daten: { 'Kunde laden': KL, 'Je Mail': { mail: mail(), vorher: null }, 'KI-Antwort prüfen': p, ...extra } });
test('Anfrage (Zeile): mit Entwurf aus „Anfrage (Daten)“; fremdes Gewerk/prüfen ohne Entwurf; Label-Fehler vermerkt', async () => {
	const [z] = await zeileLauf({ weg: 'entwurf' }, { statusCode: 200 }, { 'Anfrage (Daten)': { vorgang_id: 'V-1', status: 'antwort', grund: '', erledigt_am: JETZT } });
	assert.deepEqual(z, { vorgang_id: 'V-1', status: 'antwort', grund: '', erledigt_am: JETZT });
	const k = a.kiErgebnis(kiAntwort({ ...OK, fremdes_gewerk: true, passendes_gewerk: 'Elektro' }), CFG);
	const e = { ...a.entwurf({ cfg: CFG, ki: k }), passendes_gewerk: 'Elektro' };
	const [f] = await zeileLauf({ weg: 'markieren', e, vorgang_id: 'V-2' }, { statusCode: 200 });
	assert.equal(f.status, 'fremdes_gewerk');
	assert.equal(f.entwurf_id, '');
	assert.equal(f.grund, 'fremdes gewerk: Elektro');
	assert.equal(f.erledigt_am, JETZT);
	assert.ok(!('faellig_am' in f));
	const [u] = await zeileLauf({ weg: 'markieren', e: { art: 'pruefen', fehlende_pflicht: [] }, vorgang_id: 'V-3' }, { statusCode: 403 });
	assert.equal(u.status, 'pruefen');
	assert.equal(u.grund, 'ki unsicher – bitte prüfen (label: HTTP 403)');
});
test('Angebot-Label: gesendete Mail per internetMessageId finden, „Angebot – offen“ setzen, eigene Labels behalten', async () => {
	const g = { value: [{ id: 'G1', internetMessageId: '<s1@x>', categories: ['Kunde A'] }] };
	const [o] = await lauf(WF, 'Angebot-Label', { daten: { 'Kunde laden': KL, 'Gesendete lesen': g, 'Je Mail': { message_id: '<s1@x>' } } });
	assert.deepEqual(o, { id: 'G1', categories: ['Kunde A', 'Angebot – offen'] });
	const [n] = await lauf(WF, 'Angebot-Label', { daten: { 'Kunde laden': KL, 'Gesendete lesen': g, 'Je Mail': { message_id: '<nicht@da>' } } });
	assert.equal(n.id, '');
});
const wahl = (d, aend) => lauf(WF, 'Angebot-Label wählen', { daten: { 'Kunde laden': NF, Entscheiden: d, 'Änderung (Daten)': aend, 'Je Angebot': ZEILE } });
test('Angebot-Label wählen: beantwortet / unzustellbar / nachgefasst; sonst kein Label', async () => {
	assert.equal((await wahl({ weg: 'speichern', aenderung: {} }, { status: 'beantwortet' }))[0].label, 'angebot_beantwortet');
	assert.equal((await wahl({ weg: 'speichern', aenderung: {} }, { status: 'beendet', grund: 'unzustellbar' }))[0].label, 'angebot_unzustellbar');
	assert.equal((await wahl({ weg: 'nachfassen' }, { grund: 'nachgefasst', status: 'offen' }))[0].label, 'angebot_nachgefasst');
	assert.equal((await wahl({ weg: 'nachfassen' }, { status: 'beendet', grund: 'angebots-mail nicht gefunden' }))[0].label, '');
	assert.equal((await wahl({ weg: 'nichts' }, { geprueft_am: NF.jetzt }))[0].label, '');
	assert.equal((await wahl({ weg: 'speichern', aenderung: {} }, { faellig_am: 'x', grund: 'selbst nachgefasst' }))[0].label, '');
	assert.equal((await wahl({ weg: 'nichts' }, {}))[0].filter, "internetMessageId eq '<s1@mueller-shk.example>'");
});
test('Label-Ziele: Angebot ersetzt „offen“; beantwortet auch die Kundenantwort; ohne Ziel ein leeres Item', async () => {
	const gefunden = { statusCode: 200, body: { value: [{ id: 'A1', categories: ['Angebot – offen', 'Wichtig'] }] } };
	const z = await lauf(WF, 'Label-Ziele', { input: [gefunden], daten: { 'Kunde laden': NF, 'Angebot-Label wählen': { label: 'angebot_beantwortet' }, 'Bestätigung bauen': { antwort_id: 'R1', antwort_kategorien: [] } } });
	assert.deepEqual(z, [{ id: 'A1', categories: ['Wichtig', 'Angebot – beantwortet'] }, { id: 'R1', categories: ['Angebot – beantwortet'] }]);
	const n = await lauf(WF, 'Label-Ziele', { input: [gefunden], daten: { 'Kunde laden': NF, 'Angebot-Label wählen': { label: 'angebot_nachgefasst' } } });
	assert.deepEqual(n, [{ id: 'A1', categories: ['Wichtig', 'Angebot – nachgefasst'] }]);
	const l = await lauf(WF, 'Label-Ziele', { input: [leer], daten: { 'Kunde laden': NF, 'Angebot-Label wählen': { label: 'angebot_unzustellbar' } } });
	assert.deepEqual(l, [{ id: '', categories: [] }]);
});
test('Fehlende Labels: nur die fehlenden anlegen; Liste nicht lesbar → nichts', async () => {
	const da = { statusCode: 200, body: { value: [{ displayName: 'Dringend' }, { displayName: 'angebot – offen' }, { displayName: 'Privat' }] } };
	const f = await lauf(WF, 'Fehlende Labels', { input: [da], daten: { 'Kunde laden': NF } });
	assert.equal(f.length, 7);
	assert.ok(!f.some((x) => x.displayName === 'Dringend' || x.displayName === 'Angebot – offen'));
	assert.deepEqual(f.find((x) => x.displayName === 'Fremdes Gewerk'), { displayName: 'Fremdes Gewerk', color: 'preset12' });
	assert.deepEqual(await lauf(WF, 'Fehlende Labels', { input: [{ statusCode: 403 }], daten: { 'Kunde laden': NF } }), []);
	assert.equal(node(WF, 'Label anlegen').parameters.method, 'POST');
	assert.match(node(WF, 'Labels lesen').parameters.url, /\/outlook\/masterCategories$/);
});
test('Bestätigung bauen: gibt die Kategorien der Kundenantwort weiter', async () => {
	const [t] = await lauf(WF, 'Bestätigung bauen', { daten: { ...BST, 'Verlauf lesen': { statusCode: 200, body: { value: [{ ...KUNDEN_ANTWORT, categories: ['Privat'] }] } } } });
	assert.deepEqual(t.antwort_kategorien, ['Privat']);
});
