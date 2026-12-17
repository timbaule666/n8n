'use strict';
// Tests: Handwerk-Agent, Startpunkt (src/hbStart.js und Workflow "HB Startpunkt"). Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../src/hbStart');
const c = require('../src/hbConfig');
const v = require('../src/hbVorlage');
const bauen = require('../workflows-src/datatable/hb-startpunkt');

const TEAM = '00000000-1111-2222-3333-444444444444';
const KANAL = '19:testkanal@thread.tacv2';
const JETZT = '2026-12-17T09:00:00.000Z';
const BETREIBER = '999999999';
const spalte = (z) => z.map((x) => [x]);
const K1 = { kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', gewerk: 'SHK', workflow_id: 'AbCdEf1234567890', postfach: 'angebote@mueller-shk.example', teams_team_id: TEAM, teams_kanal_id: KANAL, telegram_chat_id: '123456789' };
const K2 = { ...K1, kunde_id: 'schmidt-dach', firmenname: 'Schmidt Bedachungen', gewerk: 'Dachdecker', workflow_id: 'ZyXwVu0987654321', telegram_chat_id: '-100123456', wochenbericht: false };
const config = (...k) => c.laden(spalte(v.REGELN), spalte([...v.KUNDEN, ...k.flatMap((x) => v.kundeZeilen(x))]));

// ================================================================ anlass
test('anlass: aus dem ausgelösten Trigger', () => {
	const lief = (n) => (name) => name === n;
	assert.equal(s.anlass(lief('Bei Fehler')), 'fehler');
	assert.equal(s.anlass(lief('Wochenbericht')), 'bericht');
	assert.equal(s.anlass(lief('Stündlich')), 'stuendlich');
	assert.equal(s.anlass(lief('Alle 10 Minuten')), 'takt');
	assert.equal(s.anlass(() => false), 'takt');
});

// ================================================================ planen
test('planen takt: je aktivem Kunden ein Aufruf "mails" mit cfg und Regeln', () => {
	const sp = {};
	const p = s.planen({ anlass: 'takt', config: config(K1, K2), jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER });
	assert.deepEqual(p.meldungen, []);
	assert.deepEqual(p.aufrufe.map((a) => [a.kunde_id, a.aktion, a.workflow_id]), [['mueller-shk', 'mails', 'AbCdEf1234567890'], ['schmidt-dach', 'mails', 'ZyXwVu0987654321']]);
	const cfg = JSON.parse(p.aufrufe[0].cfg_text);
	assert.equal(cfg.kunde_id, 'mueller-shk');
	assert.equal(cfg.gewerk, 'shk');
	assert.ok(cfg.regeln.pflichtangabe.some((x) => x.name === 'Art der Anlage'));
	assert.ok(cfg.regeln.pflichtangabe.some((x) => x.name === 'Adresse der Baustelle'));
	assert.equal(p.aufrufe[0].jetzt, JETZT);
	assert.equal(p.aufrufe[0].firmenname, 'Müller SHK GmbH');
	assert.equal(p.aufrufe[0].telegram_chat_id, '123456789');
});
test('planen takt: erster Lauf sieht 15 Minuten zurück', () => {
	const p = s.planen({ anlass: 'takt', config: config(K1), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.equal(p.aufrufe[0].seit, '2026-12-17T08:45:00.000Z');
});
test('planen stündlich: nachfassen und zustand je Kunde', () => {
	const p = s.planen({ anlass: 'stuendlich', config: config(K1, K2), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.deepEqual(p.aufrufe.map((a) => `${a.kunde_id}:${a.aktion}`), ['mueller-shk:nachfassen', 'mueller-shk:zustand', 'schmidt-dach:nachfassen', 'schmidt-dach:zustand']);
	assert.ok(p.aufrufe.every((a) => a.seit === ''));
});
test('planen bericht: nur Kunden mit Wochenbericht = ja', () => {
	const p = s.planen({ anlass: 'bericht', config: config(K1, K2), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.deepEqual(p.aufrufe.map((a) => a.kunde_id), ['mueller-shk']);
});
test('planen: pausierter Kunde (Aktiv: nein) wird nicht aufgerufen, keine Meldung', () => {
	const p = s.planen({ anlass: 'takt', config: config({ ...K1, aktiv: false }), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.deepEqual(p.aufrufe, []);
	assert.deepEqual(p.meldungen, []);
});
test('planen: unvollständiger Kunde → Meldung an seinen Chat, kein Aufruf', () => {
	const p = s.planen({ anlass: 'takt', config: config({ ...K1, postfach: 'kaputt' }, K2), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.deepEqual(p.aufrufe.map((a) => a.kunde_id), ['schmidt-dach']);
	assert.equal(p.meldungen.length, 1);
	assert.equal(p.meldungen[0].chat_id, '123456789');
	assert.match(p.meldungen[0].text, /^🏢 Müller SHK GmbH\n⚠️ Handwerk-Agent \(mueller-shk\)\nEinstellungen im Sheet unvollständig/);
	assert.match(p.meldungen[0].text, /Postfach ungültig/);
});
test('planen: unvollständiger Kunde ohne gültige Chat-ID → Betreiber', () => {
	const p = s.planen({ anlass: 'takt', config: config({ ...K1, telegram_chat_id: 'x' }), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER });
	assert.equal(p.meldungen[0].chat_id, BETREIBER);
});
test('planen: Meldung zum unvollständigen Kunden höchstens einmal am Tag', () => {
	const sp = {};
	const cf = config({ ...K1, postfach: 'kaputt' });
	assert.equal(s.planen({ anlass: 'takt', config: cf, jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 1);
	assert.equal(s.planen({ anlass: 'takt', config: cf, jetzt: '2026-12-17T20:00:00.000Z', speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 0);
	assert.equal(s.planen({ anlass: 'takt', config: cf, jetzt: '2026-12-18T09:01:00.000Z', speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 1);
});
test('planen: Fehler im Sheet → Betreiber, einmal am Tag, Kunden laufen trotzdem', () => {
	const sp = {};
	const cf = c.laden(spalte([...v.REGELN, 'Quatsch: x']), spalte(v.kundeZeilen(K1)));
	const p = s.planen({ anlass: 'takt', config: cf, jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER });
	assert.equal(p.aufrufe.length, 1);
	assert.equal(p.meldungen.length, 1);
	assert.equal(p.meldungen[0].chat_id, BETREIBER);
	assert.match(p.meldungen[0].text, /Fehler im Config-Sheet:\n• Regeln: Zeile \d+: unbekannte Art "Quatsch"/);
	assert.equal(s.planen({ anlass: 'takt', config: cf, jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 0);
});
test('planen: Sheet nicht lesbar → Betreiber, keine Aufrufe, entprellt 6 Stunden', () => {
	const sp = {};
	const p = s.planen({ anlass: 'takt', config: null, sheet_status: 403, jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER });
	assert.deepEqual(p.aufrufe, []);
	assert.match(p.meldungen[0].text, /Config-Sheet nicht lesbar \(HTTP 403\)/);
	assert.equal(s.planen({ anlass: 'takt', config: null, sheet_status: 403, jetzt: '2026-12-17T14:00:00.000Z', speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 0);
	assert.equal(s.planen({ anlass: 'takt', config: null, sheet_status: 403, jetzt: '2026-12-17T15:01:00.000Z', speicher: sp, betreiber_chat: BETREIBER }).meldungen.length, 1);
	assert.match(s.planen({ anlass: 'takt', config: null, sheet_status: undefined, jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER }).meldungen[0].text, /keine Antwort/);
});
test('planen: viele Sheet-Fehler → höchstens 10 aufgelistet', () => {
	const cf = c.laden(spalte(['# SHK', ...Array.from({ length: 15 }, (_, i) => `Quatsch${i}: x`)]), []);
	const t = s.planen({ anlass: 'takt', config: cf, jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER }).meldungen[0].text;
	assert.equal((t.match(/^• /gm) || []).length, 10);
	assert.match(t, /… und 5 weitere/);
});

// ================================================================ planen fehler (Error Trigger)
const fehlerJson = (wfId, msg = 'Graph 500', node = 'Mails lesen') => ({ execution: { id: '7', url: 'https://test.app.n8n.cloud/workflow/x/executions/7', error: { message: msg, node: { name: node } }, lastNodeExecuted: node }, workflow: { id: wfId, name: 'HB Kunde Müller' } });
test('planen fehler: Kunde per Workflow-ID gefunden → Meldung an seinen Chat', () => {
	const p = s.planen({ anlass: 'fehler', config: config(K1), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER, fehler: fehlerJson('AbCdEf1234567890') });
	assert.deepEqual(p.aufrufe, []);
	assert.equal(p.meldungen[0].chat_id, '123456789');
	assert.match(p.meldungen[0].text, /^🏢 Müller SHK GmbH\n⚠️ Handwerk-Agent \(mueller-shk\)\nEin Lauf ist mit Fehler abgebrochen\.\nSchritt: Mails lesen\nFehler: Graph 500/);
	assert.match(p.meldungen[0].text, /Ausführung: https:\/\/test\.app\.n8n\.cloud/);
});
test('planen fehler: unbekannter Workflow → Betreiber mit Workflow-Name', () => {
	const p = s.planen({ anlass: 'fehler', config: config(K1), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER, fehler: fehlerJson('Unbekannt12345678') });
	assert.equal(p.meldungen[0].chat_id, BETREIBER);
	assert.match(p.meldungen[0].text, /Workflow: HB Kunde Müller/);
});
test('planen fehler: E-Mail-Adressen im Fehlertext werden unkenntlich', () => {
	const p = s.planen({ anlass: 'fehler', config: config(K1), jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER, fehler: fehlerJson('AbCdEf1234567890', 'Postfach max.mustermann@firma.example nicht gefunden') });
	assert.doesNotMatch(p.meldungen[0].text, /mustermann/);
	assert.match(p.meldungen[0].text, /\*\*\*@\*\*\*/);
});
test('planen fehler: gleiche Meldung 6 Stunden nicht wiederholt', () => {
	const sp = {};
	const f = fehlerJson('AbCdEf1234567890');
	assert.equal(s.planen({ anlass: 'fehler', config: config(K1), jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER, fehler: f }).meldungen.length, 1);
	assert.equal(s.planen({ anlass: 'fehler', config: config(K1), jetzt: '2026-12-17T14:59:00.000Z', speicher: sp, betreiber_chat: BETREIBER, fehler: f }).meldungen.length, 0);
	assert.equal(s.planen({ anlass: 'fehler', config: config(K1), jetzt: '2026-12-17T15:01:00.000Z', speicher: sp, betreiber_chat: BETREIBER, fehler: f }).meldungen.length, 1);
});
test('planen fehler: Error Trigger und Fehlerausgang melden denselben Abbruch nur einmal', () => {
	const sp = {};
	s.planen({ anlass: 'fehler', config: config(K1), jetzt: JETZT, speicher: sp, betreiber_chat: BETREIBER, fehler: fehlerJson('AbCdEf1234567890', 'Graph 500') });
	assert.equal(s.aufrufFehler({ aufruf: { kunde_id: 'mueller-shk', workflow_id: 'AbCdEf1234567890', aktion: 'mails', telegram_chat_id: '123456789' }, fehler: { message: 'Graph 500' }, jetzt: JETZT, speicher: sp }), null);
});
test('fehlerLesen: Auslöserfehler und leere Eingabe', () => {
	assert.equal(s.fehlerLesen({ trigger: { error: { message: 'Trigger kaputt' } }, workflow: { id: 'x' } }).meldung, 'Trigger kaputt');
	const f = s.fehlerLesen(null);
	assert.equal(f.meldung, 'unbekannter Fehler');
	assert.equal(f.url, '');
	assert.equal(s.fehlerLesen({ execution: { url: 'javascript:alert(1)' } }).url, '');
});

// ================================================================ seit / nachAufruf
test('nachAufruf mails: merkt Laufbeginn minus 1 Minute, nächster Takt sieht ab dort', () => {
	const sp = {};
	assert.equal(s.nachAufruf({ aufruf: { aktion: 'mails', kunde_id: 'mueller-shk', jetzt: JETZT }, ergebnis: {}, jetzt: JETZT, speicher: sp }), null);
	assert.equal(s.seitFuer(sp, 'mueller-shk', '2026-12-17T09:10:00.000Z'), '2026-12-17T08:59:00.000Z');
});
test('seitFuer: nach langer Pause höchstens 24 Stunden zurück, nie in der Zukunft', () => {
	const sp = { hb_seit: { a: new Date('2026-12-10T00:00:00Z').getTime(), b: new Date('2026-12-18T00:00:00Z').getTime() } };
	assert.equal(s.seitFuer(sp, 'a', JETZT), '2026-12-16T09:00:00.000Z');
	assert.equal(s.seitFuer(sp, 'b', JETZT), JETZT);
});
test('seit bleibt stehen, wenn der Aufruf fehlschlägt (nächster Takt holt nach)', () => {
	const sp = {};
	s.nachAufruf({ aufruf: { aktion: 'mails', kunde_id: 'k', jetzt: JETZT }, speicher: sp, jetzt: JETZT });
	s.aufrufFehler({ aufruf: { aktion: 'mails', kunde_id: 'k', workflow_id: 'w', jetzt: '2026-12-17T09:10:00.000Z' }, fehler: { message: 'x' }, jetzt: '2026-12-17T09:10:00.000Z', speicher: sp });
	assert.equal(s.seitFuer(sp, 'k', '2026-12-17T09:20:00.000Z'), '2026-12-17T08:59:00.000Z');
});
const zust = (sp, p, t, jetzt = JETZT) => s.nachAufruf({ aufruf: { aktion: 'zustand', kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', telegram_chat_id: '123456789' }, ergebnis: { postfach_status: p, teams_status: t }, jetzt, speicher: sp });
test('nachAufruf zustand: alles ok → keine Meldung', () => {
	assert.equal(zust({}, 200, 200), null);
});
test('nachAufruf zustand: Postfach 401 → Meldung mit Hinweis auf Credential', () => {
	const m = zust({}, 401, 200);
	assert.equal(m.chat_id, '123456789');
	assert.match(m.text, /^🏢 Müller SHK GmbH\n⚠️ Handwerk-Agent \(mueller-shk\)\n• Outlook-Postfach: Anmeldung abgelaufen/);
	assert.doesNotMatch(m.text, /Teams/);
});
test('nachAufruf zustand: Teams nicht erreichbar, keine Antwort', () => {
	assert.match(zust({}, 200, 0).text, /Teams-Kanal nicht erreichbar \(HTTP keine Antwort\)/);
	assert.match(zust({}, 200, 503).text, /HTTP 503/);
});
test('nachAufruf zustand: gleiches Problem einmal am Tag, neues Problem sofort, Entwarnung', () => {
	const sp = {};
	assert.ok(zust(sp, 401, 200));
	assert.equal(zust(sp, 401, 200, '2026-12-17T10:00:00.000Z'), null);
	assert.ok(zust(sp, 401, 403, '2026-12-17T11:00:00.000Z'));
	const ok = zust(sp, 200, 200, '2026-12-17T12:00:00.000Z');
	assert.match(ok.text, /✅ Handwerk-Agent \(mueller-shk\)\nWieder in Ordnung/);
	assert.equal(zust(sp, 200, 200, '2026-12-17T13:00:00.000Z'), null);
	assert.ok(zust(sp, 401, 200, '2026-12-17T14:00:00.000Z'));
});
test('nachAufruf: andere Aktionen → nichts', () => {
	assert.equal(s.nachAufruf({ aufruf: { aktion: 'nachfassen' }, ergebnis: {}, jetzt: JETZT, speicher: {} }), null);
	assert.equal(s.nachAufruf({ aufruf: null, ergebnis: null, jetzt: JETZT, speicher: {} }), null);
});
test('aufrufFehler: Meldung mit Aktion, entprellt', () => {
	const sp = {};
	const a = { aktion: 'mails', kunde_id: 'mueller-shk', workflow_id: 'AbCdEf1234567890', firmenname: 'Müller SHK GmbH', telegram_chat_id: '123456789' };
	const m = s.aufrufFehler({ aufruf: a, fehler: { message: 'Workflow does not exist' }, jetzt: JETZT, speicher: sp });
	assert.match(m.text, /Kunden-Workflow konnte nicht ausgeführt werden \(mails\)\.\nFehler: Workflow does not exist/);
	assert.equal(s.aufrufFehler({ aufruf: a, fehler: { message: 'Workflow does not exist' }, jetzt: JETZT, speicher: sp }), null);
	assert.match(s.aufrufFehler({ aufruf: a, fehler: null, jetzt: JETZT, speicher: {} }).text, /unbekannter Fehler/);
});
test('entprellen: alte Einträge werden aufgeräumt', () => {
	const sp = { hb_alarm: { alt: new Date('2026-12-01T00:00:00Z').getTime(), kaputt: 'x' } };
	s.entprellen(sp, 'neu', JETZT, 6);
	assert.deepEqual(Object.keys(sp.hb_alarm), ['neu']);
});
test('maskieren: Adressen und Länge', () => {
	assert.equal(s.maskieren('an a.b@c.example und x@y.de'), 'an ***@*** und ***@***');
	assert.equal(s.maskieren('x'.repeat(400)).length, 300);
});
test('Meldungen: Text höchstens 3500 Zeichen', () => {
	const cf = c.laden(spalte(['# SHK', ...Array.from({ length: 12 }, (_, i) => `Quatsch${i}${'y'.repeat(30)}: ${'x'.repeat(400)}`)]), []);
	const t = s.planen({ anlass: 'takt', config: cf, jetzt: JETZT, speicher: {}, betreiber_chat: BETREIBER }).meldungen[0].text;
	assert.ok(t.length <= 3500);
});

// ================================================================ Workflow
const wf = bauen().json();
const node = (n) => wf.nodes.find((x) => x.name === n);
const ziele = (von, ausgang = 0) => ((wf.connections[von] || { main: [] }).main[ausgang] || []).map((z) => z.node);

test('Workflow: Name, Auslöser, Einstellungen, saveDataSuccessExecution none', () => {
	assert.equal(wf.name, 'HB Startpunkt');
	assert.deepEqual(wf.nodes.filter((n) => /Trigger$/i.test(n.type) || n.type.endsWith('errorTrigger')).map((n) => n.name).sort(), ['Alle 10 Minuten', 'Bei Fehler', 'Stündlich', 'Wochenbericht']);
	assert.equal(node('Alle 10 Minuten').parameters.rule.interval[0].minutesInterval, 10);
	assert.equal(node('Stündlich').parameters.rule.interval[0].expression, '15 6-19 * * *');
	assert.equal(node('Wochenbericht').parameters.rule.interval[0].expression, '0 8 * * 1');
	for (const t of ['Alle 10 Minuten', 'Stündlich', 'Wochenbericht', 'Bei Fehler']) assert.deepEqual(ziele(t), ['Einstellungen']);
	assert.equal(wf.settings.saveDataSuccessExecution, 'none');
	assert.equal(wf.settings.executionOrder, 'v1');
	assert.ok(!wf.nodes.some((n) => n.type === 'n8n-nodes-base.webhook'));
});
test('Workflow: Ablauf Einstellungen → Config lesen → Planen → Weiche → Je Kunde / Telegram', () => {
	assert.deepEqual(ziele('Einstellungen'), ['Config lesen']);
	assert.deepEqual(ziele('Config lesen'), ['Planen']);
	assert.deepEqual(ziele('Planen'), ['Aufruf oder Meldung?']);
	assert.deepEqual(ziele('Aufruf oder Meldung?', 0), ['Je Kunde']);
	assert.deepEqual(ziele('Aufruf oder Meldung?', 1), ['Telegram senden']);
	assert.deepEqual(ziele('Je Kunde', 0), []);
	assert.deepEqual(ziele('Je Kunde', 1), ['Kunden-Workflow aufrufen']);
	assert.deepEqual(ziele('Kunden-Workflow aufrufen', 0), ['Nach Aufruf']);
	assert.deepEqual(ziele('Kunden-Workflow aufrufen', 1), ['Aufruf fehlgeschlagen']);
	assert.deepEqual(ziele('Melden?', 0), ['Telegram (Kunde)']);
	assert.deepEqual(ziele('Melden?', 1), ['Je Kunde']);
	assert.deepEqual(ziele('Telegram (Kunde)'), ['Je Kunde']);
});
test('Workflow: Aufruf mit Workflow-ID aus dem Sheet, Fehler laufen weiter', () => {
	const a = node('Kunden-Workflow aufrufen');
	assert.equal(a.parameters.workflowId.value, '={{ $json.workflow_id }}');
	assert.deepEqual(Object.keys(a.parameters.workflowInputs.value), ['aktion', 'cfg', 'jetzt', 'seit']);
	assert.equal(a.onError, 'continueErrorOutput');
	assert.equal(a.alwaysOutputData, true);
	assert.equal(a.parameters.options.waitForSubWorkflow, true);
	assert.equal(node('Je Kunde').parameters.batchSize, 1);
	for (const t of ['Telegram senden', 'Telegram (Kunde)']) assert.equal(node(t).onError, 'continueRegularOutput');
});
test('Workflow: Config lesen über Google-Sheets-Credential, beide Blätter', () => {
	const l = node('Config lesen');
	assert.equal(l.parameters.nodeCredentialType, 'googleSheetsOAuth2Api');
	assert.match(l.parameters.url, /ranges=Regeln!A1:B3000&ranges=Kunden!A1:B3000/);
	assert.equal(l.parameters.options.response.response.neverError, true);
	assert.ok(!JSON.stringify(wf).includes('1HTpmnVqiKzgWRu2039'), 'Sheet-ID gehört nicht ins Repo');
});

// ---------------------------------------------------------------- Code-Nodes ausführen
function lauf(name, { input = [], daten = {}, speicher = {}, jsCode } = {}) {
	const items = input.map((json) => ({ json }));
	const $input = { first: () => items[0] || { json: {} }, all: () => items };
	const $ = (n) => (n in daten ? { isExecuted: true, first: () => ({ json: daten[n] }) } : { isExecuted: false, first: () => { throw new Error(`${n} nicht ausgeführt`); } });
	const fn = new Function('$input', '$', '$getWorkflowStaticData', 'require', `return (async () => {\n${jsCode || node(name).parameters.jsCode}\n})();`);
	return fn($input, $, () => speicher, require).then((o) => o.map((i) => i.json));
}
const mitStart = (code) => code.replace(/sheet_id: '<sheet-id>'/, "sheet_id: 'TestSheetId_1234567890abcdef'").replace(/betreiber_telegram_chat_id: '<chat-id>'/, `betreiber_telegram_chat_id: '${BETREIBER}'`);

test('Einstellungen: Platzhalter → Fehler', async () => {
	await assert.rejects(lauf('Einstellungen', { daten: { 'Alle 10 Minuten': {} } }), /Startpunkt-Einstellungen unvollständig: sheet_id, betreiber_telegram_chat_id/);
});
test('Einstellungen: ausgefüllt → Anlass aus dem Trigger', async () => {
	const jsCode = mitStart(node('Einstellungen').parameters.jsCode);
	const [a] = await lauf('Einstellungen', { daten: { 'Alle 10 Minuten': {} }, jsCode });
	assert.equal(a.anlass, 'takt');
	assert.equal(a.sheet_id, 'TestSheetId_1234567890abcdef');
	assert.equal(a.betreiber_chat, BETREIBER);
	assert.equal(a.fehler, null);
	const [b] = await lauf('Einstellungen', { daten: { 'Bei Fehler': { workflow: { id: 'x' } } }, jsCode });
	assert.equal(b.anlass, 'fehler');
	assert.deepEqual(b.fehler, { workflow: { id: 'x' } });
	assert.equal((await lauf('Einstellungen', { daten: { 'Stündlich': {} }, jsCode }))[0].anlass, 'stuendlich');
});
const sheetAntwort = (...k) => ({ statusCode: 200, body: { valueRanges: [{ values: spalte(v.REGELN) }, { values: spalte([...v.KUNDEN, ...k.flatMap((x) => v.kundeZeilen(x))]) }] } });
const einst = (anlass, fehler = null) => ({ anlass, sheet_id: 'x', betreiber_chat: BETREIBER, zone: 'Europe/Berlin', jetzt: JETZT, fehler });
test('Planen: Sheet gelesen → Aufrufe als Items mit weg "aufruf"', async () => {
	const o = await lauf('Planen', { input: [sheetAntwort(K1, K2)], daten: { Einstellungen: einst('takt') } });
	assert.deepEqual(o.map((x) => [x.weg, x.kunde_id, x.aktion]), [['aufruf', 'mueller-shk', 'mails'], ['aufruf', 'schmidt-dach', 'mails']]);
});
test('Planen: Sheet-Fehler → Meldungen zuerst, dann Aufrufe', async () => {
	const o = await lauf('Planen', { input: [sheetAntwort(K1, { ...K2, postfach: 'x' })], daten: { Einstellungen: einst('stuendlich') } });
	assert.deepEqual(o.map((x) => x.weg), ['telegram', 'aufruf', 'aufruf']);
	assert.equal(o[0].chat_id, '-100123456');
});
test('Planen: Sheet nicht lesbar (403) → nur Meldung an Betreiber', async () => {
	const o = await lauf('Planen', { input: [{ statusCode: 403, body: { error: {} } }], daten: { Einstellungen: einst('takt') } });
	assert.deepEqual(o.map((x) => [x.weg, x.chat_id]), [['telegram', BETREIBER]]);
});
test('Planen: Blatt Kunden fehlt in der Antwort → keine Kunden, keine Fehler', async () => {
	const o = await lauf('Planen', { input: [{ statusCode: 200, body: { valueRanges: [{ values: spalte(v.REGELN) }] } }], daten: { Einstellungen: einst('takt') } });
	assert.deepEqual(o, []);
});
test('Nach Aufruf: mails → weiter, seit gespeichert', async () => {
	const sp = {};
	const a = { aktion: 'mails', kunde_id: 'mueller-shk', jetzt: JETZT };
	const [o] = await lauf('Nach Aufruf', { input: [{}], daten: { 'Je Kunde': a, Einstellungen: einst('takt') }, speicher: sp });
	assert.deepEqual(o, { weg: 'weiter' });
	assert.equal(sp.hb_seit['mueller-shk'], new Date(JETZT).getTime() - 60000);
});
test('Nach Aufruf: zustand mit Fehler → telegram', async () => {
	const a = { aktion: 'zustand', kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', telegram_chat_id: '123456789' };
	const [o] = await lauf('Nach Aufruf', { input: [{ postfach_status: 401, teams_status: 200 }], daten: { 'Je Kunde': a, Einstellungen: einst('stuendlich') } });
	assert.equal(o.weg, 'telegram');
	assert.equal(o.chat_id, '123456789');
});
test('Nach Aufruf: kein Ausgabe-Item des Kunden-Workflows → weiter', async () => {
	const [o] = await lauf('Nach Aufruf', { input: [], daten: { 'Je Kunde': { aktion: 'nachfassen' }, Einstellungen: einst('stuendlich') } });
	assert.deepEqual(o, { weg: 'weiter' });
});
test('Aufruf fehlgeschlagen: Fehlertext als String oder Objekt', async () => {
	const a = { aktion: 'mails', kunde_id: 'mueller-shk', workflow_id: 'AbCdEf1234567890', firmenname: 'Müller SHK GmbH', telegram_chat_id: '123456789' };
	const [o] = await lauf('Aufruf fehlgeschlagen', { input: [{ error: 'Workflow does not exist' }], daten: { 'Je Kunde': a, Einstellungen: einst('takt') } });
	assert.equal(o.weg, 'telegram');
	assert.match(o.text, /Workflow does not exist/);
	const [p] = await lauf('Aufruf fehlgeschlagen', { input: [{ error: { message: 'Anderer Fehler' } }], daten: { 'Je Kunde': a, Einstellungen: einst('takt') } });
	assert.match(p.text, /Anderer Fehler/);
});
