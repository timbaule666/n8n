'use strict';
// IPS Angebotsüberwachung: Gewonnen/Verloren-Knöpfe (src/ipsErgebnis.js) und die betroffenen Nodes. Nur Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const e = require('../src/ipsErgebnis');
const ia = require('../src/ipsAngebot');
const h = require('./helpers/ips');

const wf = h.workflow();
const BASIS = 'https://test.app.n8n.cloud';
const AID = 'A-11111111-2222-3333-4444-555555555555';
const TOKEN = 'a'.repeat(43);
const HASH = e.tokenHash(crypto, TOKEN);
const zeile = (extra = {}) => h.zeile({ ergebnis: '', ergebnis_am: null, ergebnis_hashes: JSON.stringify([HASH]), betrag: 2600, ...extra });

// ================================================================ Grundbausteine
test('pfad: ips-ergebnis-<kunde_id> klein', () => {
	assert.equal(e.pfad('test-kunde'), 'ips-ergebnis-test-kunde');
	assert.equal(e.pfad('EPA-M365'), 'ips-ergebnis-epa-m365');
	assert.equal(e.pfad(' x '), 'ips-ergebnis-x');
});
test('tokenErzeugen: 43 Zeichen base64url, Hash = SHA-256 hex', () => {
	for (let i = 0; i < 50; i++) {
		const t = e.tokenErzeugen(crypto);
		assert.ok(e.istToken(t.token), t.token);
		assert.match(t.hash, /^[0-9a-f]{64}$/);
		assert.equal(t.hash, e.tokenHash(crypto, t.token));
	}
});
test('tokenErzeugen: Tokens sind verschieden', () => {
	const s = new Set(Array.from({ length: 200 }, () => e.tokenErzeugen(crypto).token));
	assert.equal(s.size, 200);
});
for (const t of ['', 'kurz', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}/`, null, undefined, 123]) {
	test(`istToken(${JSON.stringify(t)}) → false`, () => assert.equal(e.istToken(t), false));
}
const HASHES = [
	['', []],
	[null, []],
	['kaputt', []],
	['{}', []],
	['[1,2]', []],
	[JSON.stringify(['x', HASH]), [HASH]],
	[JSON.stringify([HASH, HASH.toUpperCase()]), [HASH]],
];
for (const [roh, erwartet] of HASHES) {
	test(`hashesLesen(${JSON.stringify(roh)})`, () => assert.deepEqual(e.hashesLesen(roh), erwartet));
}
test('hashHinzu: hängt an, ohne Doppelte, höchstens 10 (älteste fallen raus)', () => {
	let roh = '';
	const alle = [];
	for (let i = 0; i < 12; i++) {
		const x = crypto.createHash('sha256').update(String(i)).digest('hex');
		alle.push(x);
		roh = e.hashHinzu(roh, x);
	}
	assert.deepEqual(JSON.parse(roh), alle.slice(-10));
	assert.deepEqual(JSON.parse(e.hashHinzu(roh, alle[11])), [...alle.slice(2, 11), alle[11]]);
});
test('hashHinzu: aus kaputtem Wert wird eine neue Liste', () => assert.deepEqual(JSON.parse(e.hashHinzu('kaputt', HASH)), [HASH]));

const BASEN = [
	['https://firma.app.n8n.cloud/webhook-waiting/123', 'https://firma.app.n8n.cloud'],
	['https://n8n.firma.de/pfad/webhook-waiting/9', 'https://n8n.firma.de/pfad'],
];
for (const [r, b] of BASEN) test(`basisUrl(${r}) → ${b}`, () => assert.equal(e.basisUrl(r), b));
for (const r of ['', 'http://firma.de/webhook-waiting/1', 'https://firma.de/webhook/1', null]) {
	test(`basisUrl(${JSON.stringify(r)}) wirft`, () => assert.throws(() => e.basisUrl(r), /Basis-URL/));
}
test('link: Pfad je Kunde, Parameter a/e/t URL-kodiert', () => {
	const u = new URL(e.link({ basis: `${BASIS}/`, kunde_id: 'test-kunde', angebot_id: AID, ergebnis: 'gewonnen', token: TOKEN }));
	assert.equal(u.origin + u.pathname, `${BASIS}/webhook/ips-ergebnis-test-kunde`);
	assert.deepEqual(Object.fromEntries(u.searchParams), { a: AID, e: 'gewonnen', t: TOKEN });
});
test('link: unbekanntes Ergebnis wirft', () => assert.throws(() => e.link({ basis: BASIS, kunde_id: 'k', angebot_id: AID, ergebnis: 'vielleicht', token: TOKEN }), /Unbekanntes Ergebnis/));
test('links: beide Links mit demselben neuen Token, Hash passt', () => {
	const l = e.links({ c: crypto, basis: BASIS, kunde_id: 'k', angebot_id: AID });
	const tg = new URL(l.gewonnen).searchParams.get('t');
	assert.equal(new URL(l.verloren).searchParams.get('t'), tg);
	assert.equal(e.tokenHash(crypto, tg), l.hash);
	assert.equal(new URL(l.verloren).searchParams.get('e'), 'verloren');
});
test('kartenKnoepfe: Überschrift + ActionSet mit Gewonnen (positive) und Verloren (destructive)', () => {
	const k = e.kartenKnoepfe({ gewonnen: 'https://x/g', verloren: 'https://x/v' });
	assert.equal(k[0].type, 'TextBlock');
	assert.equal(k[1].type, 'ActionSet');
	assert.deepEqual(k[1].actions.map((a) => [a.type, a.url, a.style]), [['Action.OpenUrl', 'https://x/g', 'positive'], ['Action.OpenUrl', 'https://x/v', 'destructive']]);
});

// ================================================================ Anfrage lesen
test('anfrageLesen: GET aus der URL', () => {
	const a = e.anfrageLesen(crypto, { query: { a: AID, e: 'gewonnen', t: TOKEN }, body: {} });
	assert.deepEqual(a, { methode: 'GET', angebot_id: AID, ergebnis: 'gewonnen', token: TOKEN, gueltig: true, hash: HASH });
});
test('anfrageLesen: POST aus dem Formular (URL-Werte werden ignoriert)', () => {
	const a = e.anfrageLesen(crypto, { query: { a: 'A-x', e: 'gewonnen', t: 'x' }, body: { a: AID, e: 'verloren', t: TOKEN } });
	assert.equal(a.methode, 'POST');
	assert.equal(a.ergebnis, 'verloren');
	assert.equal(a.gueltig, true);
});
test('anfrageLesen: Ergebnis groß geschrieben wird erkannt', () => assert.equal(e.anfrageLesen(crypto, { query: { a: AID, e: 'GEWONNEN', t: TOKEN } }).ergebnis, 'gewonnen'));
const KAPUTT = [
	['ohne Token', { a: AID, e: 'gewonnen' }],
	['falsches Ergebnis', { a: AID, e: 'vielleicht', t: TOKEN }],
	['Angebots-ID falsch', { a: 'B-123', e: 'gewonnen', t: TOKEN }],
	['Angebots-ID mit Anhang', { a: `${AID}' or 1=1`, e: 'gewonnen', t: TOKEN }],
	['Token zu kurz', { a: AID, e: 'gewonnen', t: 'abc' }],
	['leer', {}],
];
for (const [name, q] of KAPUTT) {
	test(`anfrageLesen: ${name} → ungültig, kein Hash`, () => {
		const a = e.anfrageLesen(crypto, { query: q });
		assert.equal(a.gueltig, false);
		assert.equal(a.hash, '');
	});
}
test('anfrageLesen: ohne Eingabe → ungültig', () => assert.equal(e.anfrageLesen(crypto, undefined).gueltig, false));

// ================================================================ Prüfen
const ANFRAGE = (extra = {}) => ({ ...e.anfrageLesen(crypto, { query: { a: AID, e: 'gewonnen', t: TOKEN } }), ...extra });
const PRUEF = [
	['alles passt', ANFRAGE(), zeile(), 'test-kunde', true, 200],
	['ungültige Anfrage', { gueltig: false }, zeile(), 'test-kunde', false, 400],
	['keine Zeile', ANFRAGE(), null, 'test-kunde', false, 404],
	['Zeile ohne id', ANFRAGE(), { ...zeile(), id: undefined }, 'test-kunde', false, 404],
	['anderer Kunde', ANFRAGE(), zeile(), 'anderer-kunde', false, 404],
	['andere Angebots-ID', ANFRAGE(), zeile({ angebot_id: 'A-99999999-2222-3333-4444-555555555555' }), 'test-kunde', false, 404],
	['Hash fehlt in der Zeile', ANFRAGE(), zeile({ ergebnis_hashes: '[]' }), 'test-kunde', false, 403],
	['Spalte leer', ANFRAGE(), zeile({ ergebnis_hashes: '' }), 'test-kunde', false, 403],
	['anderes Token', ANFRAGE({ hash: e.tokenHash(crypto, 'b'.repeat(43)) }), zeile(), 'test-kunde', false, 403],
];
for (const [name, anfrage, z, kunde, ok, status] of PRUEF) {
	test(`pruefen: ${name} → ${ok ? 'ok' : status}`, () => {
		const r = e.pruefen({ anfrage, zeile: z, kunde_id: kunde });
		assert.equal(r.ok, ok);
		if (!ok) assert.equal(r.status, status);
	});
}

// ================================================================ Änderung
const JETZT = '2026-12-17T10:00:00.000Z';
for (const status of ['beantwortet', 'nachgefasst', 'beendet']) {
	test(`aenderung: Status ${status} bleibt, nur Ergebnis wird gesetzt`, () => {
		assert.deepEqual(e.aenderung({ zeile: zeile({ status }), ergebnis: 'gewonnen', jetzt: JETZT }), { ergebnis: 'gewonnen', ergebnis_am: JETZT });
	});
}
test('aenderung: offenes Angebot → beendet (kein Nachfassen mehr), Löschfrist nach Aufbewahrung', () => {
	const a = e.aenderung({ zeile: zeile({ status: 'offen' }), ergebnis: 'verloren', jetzt: JETZT, aufbewahrung_tage: 10 });
	assert.deepEqual(a, { ergebnis: 'verloren', ergebnis_am: JETZT, status: 'beendet', grund: 'verloren', erledigt_am: JETZT, loeschen_ab: '2026-12-27T10:00:00.000Z' });
});
test('aenderung: ohne Aufbewahrung → 30 Tage', () => {
	assert.equal(e.aenderung({ zeile: zeile({ status: 'offen' }), ergebnis: 'gewonnen', jetzt: JETZT }).loeschen_ab, '2027-01-16T10:00:00.000Z');
});

// ================================================================ Antwort (Seiten)
test('antwort: GET zeigt Bestätigung, speichert nichts', () => {
	const r = e.antwort({ anfrage: ANFRAGE(), zeile: zeile(), kunde_id: 'test-kunde', jetzt: JETZT, zone: 'Europe/Berlin' });
	assert.equal(r.status, 200);
	assert.equal(r.aenderung, null);
	assert.match(r.html, /<form class="karte" method="post">/);
	assert.match(r.html, /als „Gewonnen“ eintragen/);
	assert.match(r.html, new RegExp(`name="t" value="${TOKEN}"`));
	assert.match(r.html, /2\.600,00/);
});
test('antwort: POST speichert und bestätigt', () => {
	const r = e.antwort({ anfrage: ANFRAGE({ methode: 'POST', ergebnis: 'verloren' }), zeile: zeile({ status: 'beantwortet' }), kunde_id: 'test-kunde', jetzt: JETZT });
	assert.deepEqual(r.aenderung, { ergebnis: 'verloren', ergebnis_am: JETZT });
	assert.match(r.html, /Gespeichert: Verloren/);
	assert.doesNotMatch(r.html, /name="t"/);
});
test('antwort: GET bei offenem Angebot weist darauf hin, dass nicht mehr nachgefasst wird', () => {
	assert.match(e.antwort({ anfrage: ANFRAGE(), zeile: zeile({ status: 'offen' }), kunde_id: 'test-kunde', jetzt: JETZT }).html, /nicht mehr nachgefasst/);
});
test('antwort: GET zeigt bisheriges Ergebnis', () => {
	assert.match(e.antwort({ anfrage: ANFRAGE(), zeile: zeile({ ergebnis: 'verloren' }), kunde_id: 'test-kunde', jetzt: JETZT }).html, /Bisher<\/dt><dd>verloren/);
});
for (const [name, anfrage, z, status] of [['ungültig', { gueltig: false }, zeile(), 400], ['fremdes Token', ANFRAGE({ hash: 'x' }), zeile(), 403], ['gelöscht', ANFRAGE(), null, 404]]) {
	test(`antwort: ${name} → Fehlerseite ${status}, nichts gespeichert`, () => {
		const r = e.antwort({ anfrage, zeile: z, kunde_id: 'test-kunde', jetzt: JETZT });
		assert.equal(r.status, status);
		assert.equal(r.aenderung, null);
		assert.match(r.html, /Das hat nicht geklappt/);
	});
}
test('Seiten: Betreff wird HTML-sicher ausgegeben', () => {
	const r = e.antwort({ anfrage: ANFRAGE(), zeile: zeile({ betreff: '<script>alert(1)</script> & "x"' }), kunde_id: 'test-kunde', jetzt: JETZT });
	assert.doesNotMatch(r.html, /<script>/);
	assert.match(r.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;/);
});
test('Seiten: kein externes Skript, kein Tracking, noindex', () => {
	const r = e.antwort({ anfrage: ANFRAGE(), zeile: zeile(), kunde_id: 'test-kunde', jetzt: JETZT });
	assert.doesNotMatch(r.html, /<script/);
	assert.match(r.html, /noindex/);
});
test('Seiten: ohne Betrag → Wert –', () => assert.match(e.antwort({ anfrage: ANFRAGE(), zeile: zeile({ betrag: null }), kunde_id: 'test-kunde', jetzt: JETZT }).html, /Wert<\/dt><dd>–/));

// ================================================================ Wochenbericht
const W = (id, extra) => zeile({ id, angebot_id: `A-${String(id).padStart(8, '0')}-2222-3333-4444-555555555555`, ...extra });
test('ohneErgebnis: nur beantwortet/nachgefasst, ohne Ergebnis, letzte 28 Tage, größte zuerst, max 8', () => {
	const zeilen = [
		W(1, { status: 'beantwortet', erledigt_am: '2026-12-10T10:00:00Z', betrag: 100 }),
		W(2, { status: 'nachgefasst', erledigt_am: '2026-12-12T10:00:00Z', betrag: 5000 }),
		W(3, { status: 'offen', erledigt_am: null }),
		W(4, { status: 'beantwortet', erledigt_am: '2026-12-10T10:00:00Z', ergebnis: 'gewonnen' }),
		W(5, { status: 'beantwortet', erledigt_am: '2026-10-01T10:00:00Z' }),
		W(6, { status: 'beendet', grund: 'unzustellbar', erledigt_am: '2026-12-10T10:00:00Z' }),
		W(7, { status: 'beantwortet', erledigt_am: '2026-12-15T10:00:00Z', betrag: null }),
	];
	assert.deepEqual(e.ohneErgebnis({ zeilen, jetzt: JETZT }).map((z) => z.id), [2, 1, 7]);
});
test('ohneErgebnis: höchstens 8', () => {
	const zeilen = Array.from({ length: 20 }, (_, i) => W(i + 1, { status: 'beantwortet', erledigt_am: '2026-12-15T10:00:00Z', betrag: i }));
	assert.equal(e.ohneErgebnis({ zeilen, jetzt: JETZT }).length, 8);
});
test('ergebnisZahlen: zählt nach ergebnis_am in der Woche, Quote über alle', () => {
	const von = Date.parse('2026-12-07T00:00:00+01:00');
	const bis = Date.parse('2026-12-14T00:00:00+01:00');
	const zeilen = [
		W(1, { ergebnis: 'gewonnen', ergebnis_am: '2026-12-08T10:00:00Z', betrag: 1000 }),
		W(2, { ergebnis: 'gewonnen', ergebnis_am: '2026-12-09T10:00:00Z', betrag: null }),
		W(3, { ergebnis: 'verloren', ergebnis_am: '2026-12-10T10:00:00Z', betrag: 500 }),
		W(4, { ergebnis: 'gewonnen', ergebnis_am: '2026-11-01T10:00:00Z', betrag: 9000 }),
		W(5, { ergebnis: '', ergebnis_am: null }),
	];
	assert.deepEqual(e.ergebnisZahlen({ zeilen, von, bis }), { gewonnen: 2, wert_gewonnen: 1000, verloren: 1, wert_verloren: 500, quote: 75, quote_basis: 4 });
});
test('ergebnisZahlen: ohne Ergebnisse → Quote null', () => assert.equal(e.ergebnisZahlen({ zeilen: [], von: 0, bis: 1 }).quote, null));

test('berichtErgaenzen: Fakten, Liste mit Knöpfen und zu speichernde Hashes', () => {
	const zeilen = [W(1, { status: 'beantwortet', erledigt_am: '2026-12-10T10:00:00Z', betrag: 2600, ergebnis_hashes: '' }), W(2, { ergebnis: 'gewonnen', ergebnis_am: '2026-12-09T10:00:00Z', status: 'beantwortet', erledigt_am: '2026-12-09T10:00:00Z' })];
	const bericht = ia.wochenbericht({ zeilen, jetzt: '2026-12-14T07:00:00.000Z', zone: 'Europe/Berlin', kunde_name: 'Testkunde GmbH' });
	let n = 0;
	const b = e.berichtErgaenzen({ bericht, zeilen, jetzt: '2026-12-14T07:00:00.000Z', von: bericht.zeitraum.von, bis: bericht.zeitraum.bis, zone: 'Europe/Berlin', linksFuer: () => ({ hash: HASH, gewonnen: `https://x/g${++n}`, verloren: `https://x/v${n}` }) });
	const facts = b.karte.body.find((x) => x.type === 'FactSet').facts.map((f) => [f.title, f.value]);
	assert.deepEqual(facts.slice(-3), [['Gewonnen', '1 (2.600,00\u00a0€)'], ['Verloren', '0'], ['Abschlussquote', '100 % (aus 1 eingetragenen)']]);
	assert.ok(b.karte.body.some((x) => x.type === 'TextBlock' && x.text === 'Ergebnis noch offen'));
	const sets = b.karte.body.filter((x) => x.type === 'ActionSet');
	assert.equal(sets.length, 1);
	assert.equal(sets[0].actions[0].url, 'https://x/g1');
	assert.deepEqual(b.speichern, [{ id: 1, ergebnis_hashes: JSON.stringify([HASH]) }]);
	assert.equal(b.zahlen.ohne_ergebnis, 1);
	assert.equal(bericht.karte.body.some((x) => x.type === 'ActionSet'), false, 'ursprüngliche Karte unverändert');
});
test('berichtErgaenzen: nichts offen → keine Liste, nichts zu speichern, keine Quote', () => {
	const bericht = ia.wochenbericht({ zeilen: [], jetzt: JETZT, zone: 'Europe/Berlin', kunde_name: 'X' });
	const b = e.berichtErgaenzen({ bericht, zeilen: [], jetzt: JETZT, von: bericht.zeitraum.von, bis: bericht.zeitraum.bis, linksFuer: () => { throw new Error('nicht aufrufen'); } });
	assert.deepEqual(b.speichern, []);
	assert.equal(b.karte.body.some((x) => x.text === 'Ergebnis noch offen'), false);
	assert.equal(b.karte.body.find((x) => x.type === 'FactSet').facts.some((f) => f.title === 'Abschlussquote'), false);
});
test('wochenbericht: liefert Zeitraum (von/bis) der Vorwoche', () => {
	const w = ia.wochenbericht({ zeilen: [], jetzt: '2026-12-14T07:00:00.000Z', zone: 'Europe/Berlin' });
	assert.equal(new Date(w.zeitraum.von).toISOString(), '2026-12-06T23:00:00.000Z');
	assert.equal(new Date(w.zeitraum.bis).toISOString(), '2026-12-13T23:00:00.000Z');
});

// ================================================================ Nodes
const webhook = (q, body = {}) => ({ headers: {}, params: {}, query: q, body, webhookUrl: `${BASIS}/webhook/ips-ergebnis-test-kunde`, executionMode: 'production' });
test('Einstellungen: Aufruf über Ergebnis-Link → weg ergebnis mit gelesener Anfrage', async () => {
	const w = webhook({ a: AID, e: 'gewonnen', t: TOKEN });
	const [o] = await h.einstellungen(wf, { daten: { 'Ergebnis-Link': w }, input: [w] });
	assert.equal(o.weg, 'ergebnis');
	assert.equal(o.anfrage.gueltig, true);
	assert.equal(o.anfrage.hash, HASH);
});
test('Einstellungen: Ergebnis-Link mit Müll → weg ergebnis, ungültig', async () => {
	const w = webhook({ a: 'x' });
	const [o] = await h.einstellungen(wf, { daten: { 'Ergebnis-Link': w }, input: [w] });
	assert.equal(o.anfrage.gueltig, false);
});
test('Einstellungen: POST kommt über den zweiten Webhook-Ausgang – Anfrage wird aus $input gelesen (Live-Fehler)', async () => {
	// In n8n liefert $('Ergebnis-Link').first() nur Ausgang 0 (GET); bei POST ist das undefined.
	const post = { ...webhook({}, { a: AID, e: 'gewonnen', t: TOKEN }), method: undefined };
	const jsCode = h.mitEinstellungen(h.node(wf, 'Einstellungen').parameters.jsCode, h.EINSTELLUNGEN);
	const $ = (n) => (n === 'Ergebnis-Link' ? { isExecuted: true, first: () => undefined, all: () => [] } : { isExecuted: false, first: () => { throw new Error('nicht ausgeführt'); } });
	const fn = new Function('$input', '$', '$execution', 'require', `return (async () => {\n${jsCode}\n})();`);
	const [o] = (await fn({ first: () => ({ json: post }), all: () => [{ json: post }] }, $, { id: '1' }, require)).map((i) => i.json);
	assert.equal(o.weg, 'ergebnis');
	assert.equal(o.anfrage.methode, 'POST');
	assert.equal(o.anfrage.gueltig, true);
	assert.equal(o.anfrage.hash, HASH);
	assert.doesNotMatch(jsCode, /\$\('Ergebnis-Link'\)\.first\(\)/);
});
test('Angebot für Ergebnis lesen: filtert nach Kunde und Angebot, Platzhalter bei ungültiger Anfrage', () => {
	const c = h.node(wf, 'Angebot für Ergebnis lesen').parameters.filters.conditions;
	assert.equal(c[0].keyName, 'kunde_id');
	assert.equal(c[1].keyName, 'angebot_id');
	assert.match(c[1].keyValue, /__kein_angebot__/);
});
const einstE = (anfrage) => ({ ...h.einst(JETZT), weg: 'ergebnis', anfrage });
test('Ergebnis prüfen: GET → Bestätigungsseite, nichts speichern', async () => {
	const [o] = await h.code(wf, 'Ergebnis prüfen', [zeile()], { Einstellungen: einstE(ANFRAGE()) });
	assert.equal(o.status, 200);
	assert.equal(o.speichern, false);
	assert.match(o.html, /method="post"/);
});
test('Ergebnis prüfen: POST → speichern mit Ergebnis', async () => {
	const [o] = await h.code(wf, 'Ergebnis prüfen', [zeile({ status: 'beantwortet' })], { Einstellungen: einstE(ANFRAGE({ methode: 'POST' })) });
	assert.equal(o.speichern, true);
	assert.deepEqual(o.aenderung, { ergebnis: 'gewonnen', ergebnis_am: JETZT });
});
test('Ergebnis prüfen: keine Zeile gefunden → 404', async () => {
	const [o] = await h.code(wf, 'Ergebnis prüfen', [{}], { Einstellungen: einstE(ANFRAGE({ methode: 'POST' })) });
	assert.equal(o.status, 404);
	assert.equal(o.speichern, false);
});
test('Ergebnis prüfen: falsches Token → 403', async () => {
	const [o] = await h.code(wf, 'Ergebnis prüfen', [zeile({ ergebnis_hashes: '[]' })], { Einstellungen: einstE(ANFRAGE({ methode: 'POST' })) });
	assert.equal(o.status, 403);
});
test('Ergebnis (Daten): gibt genau die Änderung weiter', async () => {
	const [o] = await h.code(wf, 'Ergebnis (Daten)', [{}], { 'Ergebnis prüfen': { aenderung: { ergebnis: 'verloren', ergebnis_am: JETZT } } });
	assert.deepEqual(o, { ergebnis: 'verloren', ergebnis_am: JETZT });
});
test('Ergebnis-Seite ausliefern: HTML, Status und Sicherheits-Header', () => {
	const p = h.node(wf, 'Ergebnis-Seite ausliefern').parameters;
	assert.match(p.responseBody, /Ergebnis prüfen/);
	assert.match(p.options.responseCode, /status/);
	const hd = Object.fromEntries(p.options.responseHeaders.entries.map((x) => [x.name, x.value]));
	assert.equal(hd['Cache-Control'], 'no-store');
	assert.equal(hd['X-Frame-Options'], 'DENY');
	assert.equal(hd['Referrer-Policy'], 'no-referrer');
});
test('Aufbau: Ergebnis speichern? → ja: Daten → speichern → Seite; nein: Seite', () => {
	const c = wf.connections['Ergebnis speichern?'].main.map((x) => x.map((y) => y.node));
	assert.deepEqual(c, [['Ergebnis (Daten)'], ['Ergebnis-Seite ausliefern']]);
	assert.deepEqual(wf.connections['Ergebnis speichern'].main[0].map((y) => y.node), ['Ergebnis-Seite ausliefern']);
});

test('Meldung bauen: Karte mit Knöpfen Gewonnen/Verloren auf den Webhook des Kunden, Hash ausgegeben', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: 'entwurf-1' }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile() });
	const k = JSON.parse(o.payload.attachments[0].content);
	const set = k.body.find((b) => b.type === 'ActionSet');
	assert.ok(set);
	const [g, v] = set.actions.map((a) => new URL(a.url));
	assert.equal(g.origin + g.pathname, 'https://test.app.n8n.cloud/webhook/ips-ergebnis-test-kunde');
	assert.equal(g.searchParams.get('e'), 'gewonnen');
	assert.equal(v.searchParams.get('e'), 'verloren');
	assert.equal(g.searchParams.get('a'), h.zeile().angebot_id);
	assert.equal(e.tokenHash(crypto, g.searchParams.get('t')), o.ergebnis_hash);
	assert.equal(k.body[k.body.length - 1], set, 'Knöpfe stehen am Ende der Karte');
});
test('Fortschreiben (Daten): Hash wird an die Liste gehängt, wenn Teams die Karte angenommen hat', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile({ ergebnis_hashes: JSON.stringify([HASH]) }), 'Meldung bauen': { entwurf_id: 'e', ergebnis_hash: 'f'.repeat(64) } });
	assert.deepEqual(JSON.parse(o.ergebnis_hashes), [HASH, 'f'.repeat(64)]);
});
test('Fortschreiben (Daten): Teams fehlgeschlagen → Hash nicht gespeichert', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 500 }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile(), 'Meldung bauen': { entwurf_id: 'e', ergebnis_hash: 'f'.repeat(64) } });
	assert.equal(o.ergebnis_hashes, undefined);
});
test('Wochenbericht bauen: Liste "Ergebnis noch offen" mit Links, speichern-Liste', async () => {
	const zeilen = [W(1, { status: 'beantwortet', erledigt_am: '2026-12-10T10:00:00Z', ergebnis_hashes: '' })];
	const [o] = await h.code(wf, 'Wochenbericht bauen', zeilen, { Einstellungen: h.einst('2026-12-14T07:00:00.000Z') });
	const k = JSON.parse(o.payload.attachments[0].content);
	const set = k.body.find((b) => b.type === 'ActionSet');
	assert.match(set.actions[0].url, /^https:\/\/test\.app\.n8n\.cloud\/webhook\/ips-ergebnis-test-kunde\?/);
	assert.equal(o.speichern.length, 1);
	assert.equal(o.speichern[0].id, 1);
	assert.equal(JSON.parse(o.speichern[0].ergebnis_hashes)[0], e.tokenHash(crypto, new URL(set.actions[0].url).searchParams.get('t')));
});
test('Ergebnis-Links (Daten): nur bei Teams 201', async () => {
	const daten = { 'Wochenbericht bauen': { speichern: [{ id: 1, ergebnis_hashes: '[]' }, { id: 2, ergebnis_hashes: '[]' }] } };
	assert.equal((await h.code(wf, 'Ergebnis-Links (Daten)', [{ statusCode: 201 }], daten)).length, 2);
	assert.deepEqual(await h.code(wf, 'Ergebnis-Links (Daten)', [{ statusCode: 500 }], daten), []);
	assert.deepEqual(await h.code(wf, 'Ergebnis-Links (Daten)', [{}], daten), []);
});
test('Sicherheit: kein Klartext-Token wird in der Tabelle gespeichert (nur ergebnis_hashes)', () => {
	for (const name of ['Fortschreiben (Daten)', 'Ergebnis-Links (Daten)', 'Ergebnis (Daten)']) {
		assert.doesNotMatch(h.node(wf, name).parameters.jsCode.split('// ----- Node-Logik -----').pop(), /\btoken\s*:/, name);
	}
});
test('Ergebnis prüfen: POST bei offenem Angebot → beendet, kein Nachfassen mehr', async () => {
	const [o] = await h.code(wf, 'Ergebnis prüfen', [zeile({ status: 'offen' })], { Einstellungen: einstE(ANFRAGE({ methode: 'POST' })) });
	assert.equal(o.aenderung.status, 'beendet');
	assert.equal(o.aenderung.grund, 'gewonnen');
});

// In der Code-Umgebung von n8n fehlen URL/URLSearchParams (live gefunden): die IPS-Module dürfen sie nicht nutzen.
for (const m of ['ipsErgebnis', 'ipsAngebot', 'ipsVerlauf', 'ipsAlarm', 'angebote', 'fristen']) {
	test(`n8n-Umgebung: src/${m}.js nutzt weder URL noch URLSearchParams`, () => {
		const q = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', `${m}.js`), 'utf8');
		assert.doesNotMatch(q, /new URL\(|URLSearchParams/);
	});
}
test('n8n-Umgebung: Meldung bauen läuft ohne URL/URLSearchParams', async () => {
	const g = { URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams };
	const code = 'const URL = undefined; const URLSearchParams = undefined;\n' + h.node(wf, 'Meldung bauen').parameters.jsCode;
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: 'e1' }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile() }, code);
	assert.match(o.ergebnis_hash, /^[0-9a-f]{64}$/);
	assert.equal(globalThis.URL, g.URL);
});
test('link: Sonderzeichen im Token werden kodiert', () => {
	assert.match(e.link({ basis: BASIS, kunde_id: 'k', angebot_id: AID, ergebnis: 'verloren', token: 'a+b/c=' }), /t=a%2Bb%2Fc%3D$/);
});
