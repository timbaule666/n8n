'use strict';
// Testreihe: Fehleralarm (src/alarm.js) und Zeitfenster der Kopie (agent.seitFuer, seitMerken, loeschenAb).
// Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');
const al = require('../src/alarm');

const MIN = 60000;
const J = Date.parse(h.JETZT);
const iso = (ms) => new Date(ms).toISOString();

// ---------------------------------------------------------------- seitFuer: gemerkter Zeitpunkt von −30 h bis +2 h
for (let d = -1800; d <= 120; d += 5) {
	const soll = d > 0 ? J : d < -1440 ? J - 1440 * MIN : J + d * MIN;
	test(`seitFuer: gemerkt ${d} min → ${iso(soll)}`, () => assert.equal(h.a.seitFuer({ hb_seit: J + d * MIN }, h.JETZT), iso(soll)));
}
for (const x of [undefined, null, 'x', NaN, Infinity, {}, '123']) test(`seitFuer: gemerkt ${String(x)} → 15 min zurück`, () => assert.equal(h.a.seitFuer({ hb_seit: x }, h.JETZT), iso(J - 15 * MIN)));

// seitMerken: Start des Laufs minus 1 Minute, auch über Tages-/Jahresgrenzen.
for (let i = 0; i < 48; i++) {
	const t = Date.parse('2026-12-31T00:00:00Z') + i * 30 * MIN;
	test(`seitMerken: Lauf um ${iso(t)} → nächster ab ${iso(t - MIN)}`, () => {
		const s = h.a.seitMerken({}, iso(t));
		assert.equal(s.hb_seit, t - MIN);
		assert.equal(h.a.seitFuer(s, iso(t + 10 * MIN)), iso(t - MIN));
	});
}
test('seitMerken: ungültige Zeit ändert nichts', () => assert.deepEqual(h.a.seitMerken({ hb_seit: 5 }, 'kaputt'), { hb_seit: 5 }));

// ---------------------------------------------------------------- loeschenAb: jeder Aufbewahrungswert 1–365
for (let n = 1; n <= 365; n++) test(`loeschenAb: ${n} Tage Aufbewahrung`, () => assert.equal(h.a.loeschenAb(h.JETZT, { aufbewahrung_tage: n }), iso(J + n * 86400000)));

// ---------------------------------------------------------------- entprellen: zweite gleiche Meldung nach 0–12 h
for (let m = 0; m <= 720; m += 10) {
	const soll = m >= 360;
	test(`entprellen: gleiche Meldung nach ${m} min → ${soll ? 'senden' : 'unterdrücken'}`, () => {
		const s = {};
		assert.equal(al.entprellen(s, 'k', iso(J)), true);
		assert.equal(al.entprellen(s, 'k', iso(J + m * MIN)), soll);
		assert.equal(al.entprellen(s, 'anders', iso(J + m * MIN)), true);
	});
}

// ---------------------------------------------------------------- Meldung je Gewerk-Kunde
const KUNDEN = h.laden(h.GEWERKE.map((g) => h.kunde(g))).kunden;
const fehler = (name, x = {}) => ({ workflow: { id: 'WfId12345678', name }, execution: { id: '30294', url: 'https://timbaule.app.n8n.cloud/workflow/x/executions/30294', error: { message: 'Testfehler', node: { name: 'KI fragen' } }, lastNodeExecuted: 'KI fragen', ...x } });
const NAMEN = (id) => [`Handwerk-Agent – ${id}`, `Handwerk-Agent - ${id}`, `Handwerk-Agent – ${id} (Kopie)`, `${id}`, `HA ${id.toUpperCase()}`];
for (const g of h.GEWERKE) for (const name of NAMEN(h.kid(g))) {
	test(`Alarm ${g}: Workflow "${name}" → erste Zeile Firmenname`, () => {
		const m = al.meldung({ fehler: fehler(name), kunden: KUNDEN, sheet_ok: true, chat_id: '123', jetzt: h.JETZT, speicher: {} });
		const z = m.text.split('\n');
		assert.equal(z[0], `🏢 Test ${g} GmbH`);
		assert.equal(z[1], `⚠️ Handwerk-Agent (${h.kid(g)}): Lauf mit Fehler abgebrochen`);
		assert.ok(z.includes('Schritt: KI fragen'));
		assert.ok(z.includes('Ausführung: 30294'));
		assert.equal(m.chat_id, '123');
	});
}
for (const name of ['Handwerk-Agent – unbekannt', 'Irgendwas', 'test-shkx', 'xtest-shk']) test(`Alarm: Workflow "${name}" ohne Kunden → Workflow-Name oben`, () => {
	const m = al.meldung({ fehler: fehler(name), kunden: KUNDEN, sheet_ok: true, chat_id: '1', jetzt: h.JETZT, speicher: {} });
	assert.equal(m.text.split('\n')[0], `🏢 ${name}`);
	assert.ok(m.text.includes(`Workflow: ${name}`));
});
test('Alarm: längstes Kürzel gewinnt', () => {
	const k = h.laden([h.kunde('SHK', { kunde_id: 'mueller' }), h.kunde('SHK', { kunde_id: 'mueller-shk', firmenname: 'Müller SHK' })]).kunden;
	assert.equal(al.kundeFinden(k, { workflow_name: 'Handwerk-Agent – mueller-shk' }).kunde_id, 'mueller-shk');
	assert.equal(al.kundeFinden(k, { workflow_name: 'Handwerk-Agent – mueller' }).kunde_id, 'mueller');
});

// Zeit in der Meldung: Berlin (MEZ/MESZ, Umstellung 2026 am 29.03. und 25.10.) für jeden Monatsersten 2026.
for (let mo = 1; mo <= 12; mo++) {
	const t = `2026-${String(mo).padStart(2, '0')}-15T12:00:00.000Z`;
	const sommer = mo >= 4 && mo <= 10;
	test(`Alarm: Zeit ${t} → ${sommer ? '14' : '13'}:00 Uhr Berlin`, () => {
		const m = al.meldung({ fehler: fehler('x'), kunden: [], sheet_ok: true, chat_id: '1', jetzt: t, speicher: {} });
		assert.ok(m.text.includes(`Zeit: 15.${String(mo).padStart(2, '0')}.2026, ${sommer ? '14' : '13'}:00 Uhr`), m.text);
	});
}

// E-Mail-Adressen in Fehlermeldungen unkenntlich.
const LP = ['max', 'erika.muster', 'a_b-c', 'info+tag', 'x1'];
const DOM = ['kunde.example', 'mail.firma.example', 'test-shk.example', 'a.b.example'];
for (const lp of LP) for (const d of DOM) test(`Alarm: Adresse ${lp}@${d} unkenntlich`, () => {
	const m = al.meldung({ fehler: fehler('x', { error: { message: `Senden an ${lp}@${d} fehlgeschlagen <${lp}@${d}>` } }), kunden: [], sheet_ok: true, chat_id: '1', jetzt: h.JETZT, speicher: {} });
	assert.ok(!m.text.includes(`${lp}@`));
	assert.ok(m.text.includes('***@***'));
});
test('Alarm: Sheet nicht lesbar → Hinweiszeile', () => assert.ok(al.meldung({ fehler: fehler('x'), kunden: [], sheet_ok: false, chat_id: '1', jetzt: h.JETZT, speicher: {} }).text.includes('Config-Sheet war nicht lesbar')));
test('Alarm: Link nur mit https', () => assert.ok(!al.meldung({ fehler: fehler('x', { url: 'http://x.example' }), kunden: [], sheet_ok: true, chat_id: '1', jetzt: h.JETZT, speicher: {} }).text.includes('http://')));
test('Alarm: höchstens 3500 Zeichen', () => assert.ok(al.meldung({ fehler: fehler('x', { error: { message: 'x '.repeat(5000) } }), kunden: [], sheet_ok: true, chat_id: '1', jetzt: h.JETZT, speicher: {} }).text.length <= 3500));
