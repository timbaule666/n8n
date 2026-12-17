'use strict';
// Tests: Kunde aus dem Sheet laden, Zeitfenster für neue Mails, Fehleralarm (src/agent.js, src/alarm.js).
// Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/agent');
const c = require('../src/config');
const v = require('../src/vorlage');
const al = require('../src/alarm');

const JETZT = '2026-12-17T09:00:00.000Z';
const spalte = (z) => z.map((x) => [x]);
const KUNDE = { kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', gewerk: 'SHK', postfach: 'angebote@mueller-shk.example' };
const laden = (...kunden) => c.laden(spalte(v.REGELN), spalte(kunden.flatMap((k) => v.kundeZeilen(k))));

// ================================================================ kundeLaden
test('kundeLaden: eigener Abschnitt → cfg mit Regeln des Gewerks', () => {
	const r = a.kundeLaden(laden(KUNDE, { ...KUNDE, kunde_id: 'anderer', firmenname: 'Andere GmbH' }), 'mueller-shk');
	assert.equal(r.aktiv, true);
	assert.equal(r.cfg.kunde_id, 'mueller-shk');
	assert.equal(r.cfg.firmenname, 'Müller SHK GmbH');
	assert.equal(r.cfg.postfach, 'angebote@mueller-shk.example');
	assert.ok(r.cfg.regeln.pflichtangabe.some((x) => x.name === 'Art der Anlage'));
	assert.deepEqual(r.cfg.angebote, { aktiv: true, tage: 3, anzahl: 1 });
});
test('kundeLaden: Kürzel ohne Groß/Klein und mit Leerzeichen', () => {
	assert.equal(a.kundeLaden(laden(KUNDE), ' Mueller-SHK ').cfg.kunde_id, 'mueller-shk');
});
test('kundeLaden: Aktiv: nein → aktiv false (Kopie beendet sich ohne Meldung)', () => {
	assert.deepEqual(a.kundeLaden(laden({ ...KUNDE, aktiv: false }), 'mueller-shk'), { aktiv: false });
});
test('kundeLaden: ohne Teams/Telegram/Workflow-ID trotzdem aktiv', () => {
	const r = a.kundeLaden(laden(KUNDE), 'mueller-shk');
	assert.equal(r.aktiv, true);
	assert.equal(r.cfg.teams_team_id, '');
});
test('kundeLaden: Kunde fehlt im Sheet → Fehler mit Hinweis auf die Überschrift', () => {
	assert.throws(() => a.kundeLaden(laden(KUNDE), 'schmidt-elektro'), /Kunde "schmidt-elektro" nicht im Config-Sheet gefunden.*# Kunde: schmidt-elektro/);
	assert.throws(() => a.kundeLaden(null, 'x1'), /nicht im Config-Sheet/);
});
test('kundeLaden: unvollständig → Fehler mit Zeilen, E-Mail-Adressen unkenntlich', () => {
	assert.throws(() => a.kundeLaden(laden({ ...KUNDE, postfach: 'kein-postfach' }), 'mueller-shk'), /Einstellungen im Sheet unvollständig: .*Postfach ungültig/);
	const cf = c.laden(spalte(v.REGELN), spalte(['# Kunde: mueller-shk', 'Firmenname: X', 'Gewerk: SHK', 'Postfach: angebote@mueller-shk.example', 'Quatsch max@kunde.example']));
	assert.throws(() => a.kundeLaden(cf, 'mueller-shk'), (e) => /unvollständig/.test(e.message) && !/max@kunde/.test(e.message));
});
test('kundeLaden: unbekanntes Gewerk → Fehler', () => {
	assert.throws(() => a.kundeLaden(laden({ ...KUNDE, gewerk: 'Maler' }), 'mueller-shk'), /unvollständig: .*Gewerk/);
});

// ================================================================ Zeitfenster
test('seitFuer: erster Lauf → 15 Minuten zurück', () => {
	assert.equal(a.seitFuer({}, JETZT), '2026-12-17T08:45:00.000Z');
	assert.equal(a.seitFuer(undefined, JETZT), '2026-12-17T08:45:00.000Z');
});
test('seitFuer: gemerkter Zeitpunkt, höchstens 24 Stunden zurück, nie in der Zukunft', () => {
	assert.equal(a.seitFuer({ hb_seit: Date.parse('2026-12-17T08:49:00Z') }, JETZT), '2026-12-17T08:49:00.000Z');
	assert.equal(a.seitFuer({ hb_seit: Date.parse('2026-12-10T00:00:00Z') }, JETZT), '2026-12-16T09:00:00.000Z');
	assert.equal(a.seitFuer({ hb_seit: Date.parse('2026-12-18T00:00:00Z') }, JETZT), JETZT);
	assert.equal(a.seitFuer({ hb_seit: 'kaputt' }, JETZT), '2026-12-17T08:45:00.000Z');
});
test('seitMerken: Start des Laufs minus 1 Minute; danach liest seitFuer genau das', () => {
	const s = {};
	a.seitMerken(s, JETZT);
	assert.equal(s.hb_seit, Date.parse('2026-12-17T08:59:00Z'));
	assert.equal(a.seitFuer(s, '2026-12-17T09:10:00.000Z'), '2026-12-17T08:59:00.000Z');
	assert.deepEqual(a.seitMerken({}, 'kaputt'), {});
});

// ================================================================ Fehleralarm
const KUNDEN = laden(KUNDE, { ...KUNDE, kunde_id: 'shk', firmenname: 'Kurz GmbH' }, { ...KUNDE, kunde_id: 'dach-meier', firmenname: 'Dach Meier', gewerk: 'Dachdecker', workflow_id: 'WfDachMeier12345' }).kunden;
const fehler = (x = {}) => ({
	execution: { id: '4711', url: 'https://test.app.n8n.cloud/workflow/abc/executions/4711', lastNodeExecuted: 'KI fragen', error: { message: 'OpenAI: Fehler 500 bei max@kunde.example', node: { name: 'KI fragen' } }, ...(x.execution || {}) },
	workflow: { id: 'WfMueller1234567', name: 'Handwerk-Agent – mueller-shk', ...(x.workflow || {}) },
});
const melde = (f, extra = {}) => al.meldung({ fehler: f, kunden: KUNDEN, sheet_ok: true, chat_id: '123456789', jetzt: JETZT, speicher: {}, zone: 'Europe/Berlin', ...extra });

test('Alarm: erste Zeile = Firmenname, dann Schritt, Fehler, Zeit, Ausführung', () => {
	const m = melde(fehler());
	const z = m.text.split('\n');
	assert.equal(m.chat_id, '123456789');
	assert.equal(z[0], '🏢 Müller SHK GmbH');
	assert.equal(z[1], '⚠️ Handwerk-Agent (mueller-shk): Lauf mit Fehler abgebrochen');
	assert.ok(z.includes('Schritt: KI fragen'));
	assert.ok(z.includes('Fehler: OpenAI: Fehler 500 bei ***@***'));
	assert.ok(z.includes('Zeit: 17.12.2026, 10:00 Uhr'));
	assert.ok(z.includes('Ausführung: 4711'));
	assert.ok(z.includes('https://test.app.n8n.cloud/workflow/abc/executions/4711'));
	assert.doesNotMatch(m.text, /max@kunde/);
});
test('Alarm: Kunde über Workflow-ID aus dem Sheet (Name egal)', () => {
	const m = melde(fehler({ workflow: { id: 'WfDachMeier12345', name: 'Irgendwas' } }));
	assert.match(m.text, /^🏢 Dach Meier\n⚠️ Handwerk-Agent \(dach-meier\)/);
});
test('Alarm: Kunde über den Namen; längstes Kürzel gewinnt ("mueller-shk" vor "shk")', () => {
	assert.match(melde(fehler()).text, /^🏢 Müller SHK GmbH/);
	assert.match(melde(fehler({ workflow: { id: 'x', name: 'Handwerk-Agent – shk' } })).text, /^🏢 Kurz GmbH/);
});
test('Alarm: unbekannter Workflow / Sheet nicht lesbar → Workflow-Name oben, Hinweis', () => {
	const m = melde(fehler({ workflow: { id: 'x', name: 'Handwerk-Agent – unbekannt' } }), { kunden: [], sheet_ok: false });
	const z = m.text.split('\n');
	assert.equal(z[0], '🏢 Handwerk-Agent – unbekannt');
	assert.equal(z[1], '⚠️ Handwerk-Agent: Lauf mit Fehler abgebrochen');
	assert.ok(z.includes('Workflow: Handwerk-Agent – unbekannt'));
	assert.match(m.text, /Config-Sheet war nicht lesbar/);
	assert.match(al.meldung({ fehler: {}, kunden: [], sheet_ok: false, chat_id: '1', jetzt: JETZT, speicher: {} }).text, /^🏢 Handwerk-Agent\n/);
});
test('Alarm: gleiche Meldung 6 Stunden lang nur einmal, anderer Fehler sofort', () => {
	const s = {};
	assert.ok(melde(fehler(), { speicher: s }));
	assert.equal(melde(fehler(), { speicher: s, jetzt: '2026-12-17T14:59:00.000Z' }), null);
	assert.ok(melde(fehler({ execution: { error: { message: 'anderer Fehler' } } }), { speicher: s }));
	assert.ok(melde(fehler(), { speicher: s, jetzt: '2026-12-17T15:01:00.000Z' }));
});
test('Alarm: Fehler aus dem Trigger (z. B. Zeitplan) und ohne Node', () => {
	const m = al.meldung({ fehler: { trigger: { error: { message: 'Trigger kaputt' } }, workflow: { id: 'WfMueller1234567', name: 'Handwerk-Agent – mueller-shk' }, execution: {} }, kunden: KUNDEN, sheet_ok: true, chat_id: '1', jetzt: JETZT, speicher: {} });
	assert.match(m.text, /Fehler: Trigger kaputt/);
	assert.doesNotMatch(m.text, /Schritt:/);
});
test('Alarm: fehlerLesen ignoriert unsichere Werte (Link ohne https, ID mit Sonderzeichen)', () => {
	const f = al.fehlerLesen({ execution: { id: '1; rm', url: 'javascript:alert(1)' } });
	assert.equal(f.ausfuehrung, '');
	assert.equal(f.url, '');
});
test('Alarm: Text höchstens 3500 Zeichen', () => {
	const m = melde(fehler({ execution: { error: { message: 'x'.repeat(10000) } } }));
	assert.ok(m.text.length <= 3500);
});
test('entprellen: alte Einträge (> 7 Tage) werden aufgeräumt', () => {
	const s = { hb_alarm: { alt: Date.parse('2026-12-01T00:00:00Z'), neu: Date.parse('2026-12-17T08:00:00Z') } };
	al.entprellen(s, 'x', JETZT);
	assert.deepEqual(Object.keys(s.hb_alarm).sort(), ['neu', 'x']);
});
