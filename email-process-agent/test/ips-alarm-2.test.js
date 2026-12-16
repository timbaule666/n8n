'use strict';
// IPS Angebotsüberwachung – Telegram, Teil 2: Kundenname, Unkenntlichmachen, Fehler lesen, Entprellen und die
// stündliche Prüfung von Postfach und Teams als Tabellen. Nur erfundene Daten.
const test = require('node:test');
const assert = require('node:assert/strict');
const al = require('../src/ipsAlarm');

const JETZT = '2026-12-17T10:00:00.000Z';
const STUNDE = 3600000;
const spaeter = (h) => new Date(new Date(JETZT).getTime() + h * STUNDE).toISOString();

// ---------------------------------------------------------------- Kundenname in der ersten Zeile
const NAMEN = ['Müller Logistik GmbH', 'Schmidt & Söhne KG', 'A.B.C. Transporte', 'Spedition 24/7', 'Ölhandel Nord e.K.', 'Café Rösterei', 'IPS GmbH', 'Kühne-Transport', "O'Brien Freight Ltd", 'Logistik 2000'];
for (const n of NAMEN) {
	test(`Kundenname: "${n}" steht als erste Zeile in Fehler- und Zustandsmeldung`, () => {
		const f = al.fehlerMeldung({ kunde_name: n, kunde_id: 'k1', fehler: { art: 'ausfuehrung', node: 'X', meldung: 'kaputt' }, jetzt: JETZT, speicher: {} });
		assert.equal(f.split('\n')[0], `🏢 ${n}`);
		const z = al.zustandPruefen({ kunde_name: n, kunde_id: 'k1', postfach_status: 500, teams_status: 200, jetzt: JETZT, speicher: {} });
		assert.equal(z.text.split('\n')[0], `🏢 ${n}`);
	});
}
for (const [name, id, erwartet] of [['', 'mueller', '🏢 mueller'], [null, 'mueller', '🏢 mueller'], ['  ', 'k-2', '🏢 k-2'], ['', '', '🏢 Unbekannter Kunde'], [undefined, undefined, '🏢 Unbekannter Kunde'], ['\n\nMüller\n', 'm', '🏢 Müller'], ['A\tB', 'm', '🏢 A B']]) {
	test(`Kundenname: ${JSON.stringify(name)} / ${JSON.stringify(id)} → "${erwartet}"`, () => {
		assert.equal(al.kundeZeile(name, id), erwartet);
	});
}
test('Kundenname: Entwarnung beginnt ebenfalls mit dem Kundennamen', () => {
	const s = {};
	al.zustandPruefen({ kunde_name: 'Müller GmbH', kunde_id: 'm', postfach_status: 401, teams_status: 200, jetzt: JETZT, speicher: s });
	const ok = al.zustandPruefen({ kunde_name: 'Müller GmbH', kunde_id: 'm', postfach_status: 200, teams_status: 200, jetzt: spaeter(1), speicher: s });
	assert.equal(ok.text.split('\n')[0], '🏢 Müller GmbH');
	assert.ok(ok.text.split('\n')[1].startsWith('✅'));
});

// ---------------------------------------------------------------- E-Mail-Adressen unkenntlich
const ADRESSEN = ['max@example.com', 'Max.Muster@Example.COM', 'a.b-c_d+e@sub.example.org', 'info@firma.de', 'x@y.io', 'first.last@very.long.subdomain.example.net', 'user123@example.co.uk', 'ä@example.com'];
for (const a of ADRESSEN) {
	test(`Unkenntlich: ${a.replace(/^[^@]+/, '…')} verschwindet aus Fehlertexten`, () => {
		const m = al.maskieren(`Empfänger ${a} unbekannt (<${a}>)`);
		assert.ok(!m.includes(a), m);
		assert.ok(m.includes('***@***'));
	});
}
for (const max of [5, 10, 20, 50, 100, 300]) {
	test(`Unkenntlich: Länge höchstens ${max} Zeichen`, () => {
		const m = al.maskieren('x'.repeat(1000), max);
		assert.ok(m.length <= max);
		assert.ok(m.endsWith('…'));
	});
}
for (const [ein, aus] of [['  viel   Platz  ', 'viel Platz'], ['Zeile1\nZeile2', 'Zeile1 Zeile2'], ['', ''], [null, ''], [undefined, ''], [42, '42']]) {
	test(`Unkenntlich: ${JSON.stringify(ein)} → ${JSON.stringify(aus)}`, () => {
		assert.equal(al.maskieren(ein), aus);
	});
}

// ---------------------------------------------------------------- Fehler aus dem Error Trigger lesen
const FEHLER_FAELLE = [
	['Ausführungsfehler mit Node-Objekt', { execution: { id: '17', url: 'https://x.app.n8n.cloud/workflow/1/executions/17', error: { message: 'Bad request', node: { name: 'Verlauf lesen' } } } }, { art: 'ausfuehrung', node: 'Verlauf lesen', meldung: 'Bad request', execution_id: '17' }],
	['Ausführungsfehler mit Node-Name als Text', { execution: { id: 3, error: { message: 'x', node: 'Angebot merken' } } }, { art: 'ausfuehrung', node: 'Angebot merken', execution_id: '3' }],
	['Ausführungsfehler ohne Node → lastNodeExecuted', { execution: { id: 4, lastNodeExecuted: 'Entscheiden', error: { message: 'x' } } }, { node: 'Entscheiden' }],
	['Auslöserfehler', { trigger: { error: { message: 'Token abgelaufen' } } }, { art: 'ausloeser', meldung: 'Token abgelaufen', execution_id: '' }],
	['Beschreibung statt Meldung', { execution: { id: 5, error: { description: 'Beschreibung' } } }, { meldung: 'Beschreibung' }],
	['kein Text → unbekannter Fehler', { execution: { id: 6, error: {} } }, { meldung: 'unbekannter Fehler' }],
	['leere Eingabe', {}, { art: 'ausloeser', node: '', meldung: 'unbekannter Fehler', url: '', execution_id: '' }],
	['null', null, { art: 'ausloeser', meldung: 'unbekannter Fehler' }],
	['Adresse in der Meldung', { execution: { id: 7, error: { message: 'Mailbox max@example.com not found' } } }, { meldung: 'Mailbox ***@***' }],
];
for (const [name, ein, erwartet] of FEHLER_FAELLE) {
	test(`Fehler lesen: ${name}`, () => {
		const f = al.fehlerLesen(ein);
		for (const [k, v] of Object.entries(erwartet)) {
			if (k === 'meldung' && v.endsWith('***@***')) assert.ok(f.meldung.startsWith(v), f.meldung);
			else assert.equal(f[k], v, k);
		}
	});
}
for (const [url, ok] of [['https://x.app.n8n.cloud/e/1', true], ['http://x.app.n8n.cloud/e/1', false], ['javascript:alert(1)', false], ['', false], [undefined, false], ['ftp://x', false], ['HTTPS://X', false], ['https://', true]]) {
	test(`Fehler lesen: Link ${JSON.stringify(url)} → ${ok ? 'übernommen' : 'weggelassen'}`, () => {
		assert.equal(al.fehlerLesen({ execution: { id: 1, url, error: { message: 'x' } } }).url, ok ? url : '');
	});
}

// ---------------------------------------------------------------- Entprellen
for (const sperre of [1, 2, 6, 12, 24]) {
	test(`Entprellen: Sperre ${sperre} h – kurz davor gesperrt, danach wieder frei`, () => {
		const s = {};
		assert.equal(al.entprellen(s, 'k', JETZT, sperre), true);
		assert.equal(al.entprellen(s, 'k', new Date(new Date(JETZT).getTime() + sperre * STUNDE - 1000).toISOString(), sperre), false);
		assert.equal(al.entprellen(s, 'k', spaeter(sperre), sperre), true);
	});
}
test('Entprellen: verschiedene Schlüssel stören sich nicht', () => {
	const s = {};
	assert.equal(al.entprellen(s, 'a', JETZT, 6), true);
	assert.equal(al.entprellen(s, 'b', JETZT, 6), true);
	assert.equal(al.entprellen(s, 'a', JETZT, 6), false);
});
test('Entprellen: Einträge älter als 7 Tage werden aufgeräumt', () => {
	const s = { ips_alarm: { alt: new Date(JETZT).getTime() - 8 * 24 * STUNDE, kaputt: 'x' } };
	al.entprellen(s, 'neu', JETZT, 6);
	assert.deepEqual(Object.keys(s.ips_alarm), ['neu']);
});
test('Entprellen: Speicher ohne ips_alarm wird angelegt', () => {
	const s = { ips_alarm: 'kaputt' };
	assert.equal(al.entprellen(s, 'k', JETZT, 6), true);
	assert.equal(typeof s.ips_alarm, 'object');
});
test('Entprellen: Sperre 0 → immer frei', () => {
	const s = {};
	for (let i = 0; i < 5; i++) assert.equal(al.entprellen(s, 'k', JETZT, 0), true);
});

// ---------------------------------------------------------------- stündliche Prüfung: alle Statuskombinationen
const STATUS = [200, 401, 403, 404, 429, 500, 503, 0, undefined];
for (const p of STATUS) {
	for (const t of STATUS) {
		test(`Zustand: Postfach ${p} / Teams ${t}`, () => {
			const r = al.zustandPruefen({ kunde_name: 'Test GmbH', kunde_id: 'k', postfach_status: p, teams_status: t, jetzt: JETZT, speicher: {} });
			assert.equal(r.probleme.length, (p !== 200) + (t !== 200));
			if (p === 200 && t === 200) return assert.equal(r.text, null);
			assert.ok(r.text.startsWith('🏢 Test GmbH\n⚠️ IPS Angebotsüberwachung (k)'));
			assert.equal(r.text.includes('Outlook-Credential neu verbinden'), p === 401 || p === 403);
			assert.equal(r.text.includes('Teams-Credential neu verbinden'), t === 401 || t === 403);
			assert.equal(r.text.includes('Outlook-Postfach nicht erreichbar'), p !== 200 && p !== 401 && p !== 403);
			assert.equal(r.text.includes('Teams-Kanal nicht erreichbar'), t !== 200 && t !== 401 && t !== 403);
			if (!p || !t) assert.ok(r.text.includes('keine Antwort'));
			assert.ok(!/angebot(e)? (ist|sind) seit/i.test(r.text), 'keine Meldung zu Angeboten');
		});
	}
}

// ---------------------------------------------------------------- Ablauf über mehrere Stunden
test('Zustand: Problem → 23 h Ruhe → nach 24 h wieder gemeldet → behoben → Entwarnung → danach Ruhe', () => {
	const s = {};
	const lauf = (h, p) => al.zustandPruefen({ kunde_name: 'T', kunde_id: 'k', postfach_status: p, teams_status: 200, jetzt: spaeter(h), speicher: s }).text;
	assert.ok(lauf(0, 401));
	for (let h = 1; h < 24; h++) assert.equal(lauf(h, 401), null, `Stunde ${h}`);
	assert.ok(lauf(24, 401));
	assert.ok(lauf(25, 200).includes('Wieder in Ordnung'));
	assert.equal(lauf(26, 200), null);
});
test('Zustand: neues Problem wird sofort gemeldet, auch innerhalb der Sperre', () => {
	const s = {};
	const lauf = (h, p, t) => al.zustandPruefen({ kunde_id: 'k', postfach_status: p, teams_status: t, jetzt: spaeter(h), speicher: s }).text;
	assert.ok(lauf(0, 401, 200));
	assert.ok(lauf(1, 401, 500));
	assert.ok(lauf(2, 200, 500));
});
test('Zustand: fällige Angebote im Aufruf werden ignoriert', () => {
	const r = al.zustandPruefen({ kunde_id: 'k', postfach_status: 200, teams_status: 200, faellige: [{ angebot_id: 'A', faellig_am: '2026-12-01T00:00:00Z' }], jetzt: JETZT, speicher: {} });
	assert.equal(r.text, null);
	assert.deepEqual(r.probleme, []);
});
test('Zustand: Text höchstens 3500 Zeichen (Telegram-Grenze 4096)', () => {
	const r = al.zustandPruefen({ kunde_name: 'x'.repeat(80), kunde_id: 'k', postfach_status: 500, teams_status: 500, jetzt: JETZT, speicher: {} });
	assert.ok(r.text.length <= 3500);
});
test('Fehlermeldung: Text höchstens 3500 Zeichen', () => {
	const t = al.fehlerMeldung({ kunde_name: 'K', kunde_id: 'k', fehler: { node: 'n'.repeat(5000), meldung: 'm'.repeat(300) }, jetzt: JETZT, speicher: {} });
	assert.ok(t.length <= 3500);
});
