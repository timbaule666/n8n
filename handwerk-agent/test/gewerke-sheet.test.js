'use strict';
// Testreihe: Google Sheet je Gewerk (config.laden, kundenLesen, regelnFuer) und begriffFinden.
// Sollwerte sind aus dem Vorlage-Text abgeschrieben, nicht aus dem Parser. Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');
const { c } = h;

const ALLE = h.laden(h.GEWERKE.map((g) => h.kunde(g)));
test('Sheet: Vorlage ohne Fehler, sieben Abschnitte (Alle + 6 Gewerke)', () => {
	assert.deepEqual(ALLE.fehler, []);
	assert.deepEqual(Object.keys(ALLE.gewerke), ['alle', 'shk', 'elektro', 'dachdecker', 'metallbau', 'fensterbau', 'trockenbau']);
});

// ---------------------------------------------------------------- Regeln je Gewerk
for (const g of h.GEWERKE) {
	const k = ALLE.kunden.find((x) => x.kunde_id === h.kid(g));
	test(`${g}: Kunde fehlerfrei und aktiv`, () => { assert.deepEqual(k.fehler, []); assert.equal(k.aktiv, true); });
	test(`${g}: Gewerk-Name aus der Überschrift`, () => assert.equal(k.cfg.gewerk_name, g));
	test(`${g}: Pflichtangaben (Alle + Gewerk, in Reihenfolge)`, () => assert.deepEqual(k.regeln.pflichtangabe.map((x) => x.name), h.pflichtVon(g)));
	test(`${g}: weitere Angaben`, () => assert.deepEqual(k.regeln.angabe.map((x) => x.name), h.angabeVon(g)));
	test(`${g}: Angebotswörter`, () => assert.deepEqual(k.regeln.angebot_erkennen, h.angebotWoerter(g)));
	test(`${g}: jede Pflichtangabe hat eine Rückfrage mit Fragezeichen`, () => { for (const x of k.regeln.pflichtangabe) assert.match(x.frage, /\?$/); });
	test(`${g}: jede weitere Angabe hat eine Rückfrage mit Fragezeichen`, () => { for (const x of k.regeln.angabe) assert.match(x.frage, /\?$/); });
	test(`${g}: genau ein Nachfass-Satz`, () => assert.equal(k.regeln.nachfass_satz.length, 1));
	test(`${g}: Hinweise (2 für alle + ${h.SOLL[g].hinweise} vom Gewerk)`, () => assert.equal(k.regeln.hinweis.length, 2 + h.SOLL[g].hinweise));
	test(`${g}: Anfrage- und Ignorieren-Wörter von "Alle Gewerke"`, () => {
		assert.deepEqual(k.regeln.anfrage_erkennen, ['Bitte um ein Angebot', 'Kostenvoranschlag', 'Was würde das kosten', 'Anfrage']);
		assert.deepEqual(k.regeln.ignorieren, ['Newsletter', 'Abmelden']);
	});
	test(`${g}: Nachfass-Zusatz = Nachfass-Satz`, () => assert.equal(h.a.nachfassZusatz(h.CFG[g]), k.regeln.nachfass_satz[0]));

	// Eigene Regel des Kunden ersetzt die gleichnamige des Gewerks bzw. von "Alle".
	for (const n of [...h.pflichtVon(g), ...h.angabeVon(g)]) {
		const art = h.pflichtVon(g).includes(n) ? 'Pflichtangabe' : 'Angabe';
		test(`${g}: eigene Regel "${art}: ${n}" ersetzt die Vorlage`, () => {
			const kk = h.laden([h.kunde(g, { eigene_regeln: [`${art}: ${n.toUpperCase()} | Eigene Frage zu ${n}?`] })]).kunden[0];
			const liste = art === 'Pflichtangabe' ? kk.regeln.pflichtangabe : kk.regeln.angabe;
			assert.equal(liste.length, (art === 'Pflichtangabe' ? h.pflichtVon(g) : h.angabeVon(g)).length);
			assert.equal(liste.find((x) => x.frage === `Eigene Frage zu ${n}?`).name, n.toUpperCase());
		});
	}
	test(`${g}: eigene neue Pflichtangabe kommt hinten dazu → Rückfrage, zuerst diese Frage`, () => {
		const cfg = h.a.kundeLaden(h.laden([h.kunde(g, { eigene_regeln: ['Pflichtangabe: Zufahrt | Ist die Baustelle mit dem LKW erreichbar?'] })]), h.kid(g)).cfg;
		const alles = Object.fromEntries(h.pflichtVon(g).map((n) => [n, 'x']));
		const e = h.a.entwurf({ cfg, ki: { angaben: alles, name: '', einleitung: '' } });
		assert.equal(e.art, 'rueckfrage');
		assert.deepEqual(e.fehlende_pflicht, ['Zufahrt']);
		assert.deepEqual(e.fragen, ['Ist die Baustelle mit dem LKW erreichbar?', ...h.CFG[g].regeln.angabe.slice(0, 2).map((x) => x.frage)]);
	});
	test(`${g}: Aktiv: nein → kundeLaden aktiv false`, () => assert.deepEqual(h.a.kundeLaden(h.laden([h.kunde(g, { aktiv: false })]), h.kid(g)), { aktiv: false }));
}

// ---------------------------------------------------------------- Feld-Schreibweisen im Blatt Kunden
const IDS = h.GEWERKE.map((g) => g.toLowerCase());
const BEISPIEL = { text: 'Testwert', gewerk: 'Elektro', janein: 'nein', zahl: '2', fristart: 'Kalendertage', bundesland: 'BY', liste: '12-24', tage: '1-6', uhrzeit: '06:30', sprache: 'en', anrede: 'Du' };
const BESONDERS = { workflow_id: 'AbCdEf1234567890', postfach: 'post@test.example', teams_team_id: '00000000-1111-2222-3333-444444444444', teams_kanal_id: '19:x@thread.tacv2', telegram_chat_id: '123456789', zeitzone: 'Europe/Vienna', arbeitszeit_bis: '18:00' };
const basis = { firmenname: 'Firmenname: Test', gewerk: 'Gewerk: SHK', postfach: 'Postfach: a@test.example' };
for (const [k, namen, art] of c.KUNDEN_FELDER) for (const n of namen) for (const form of ['zelle', 'spalten', 'klein']) {
	const roh = BESONDERS[k] || BEISPIEL[art];
	test(`Kunden-Blatt: "${n}" (${form}) → ${k}`, () => {
		const zeilen = [['# Kunde: test-shk'], ...Object.entries(basis).filter(([b]) => b !== k).map(([, z]) => [z])];
		if (form === 'spalten') zeilen.push([`${n}:`, roh]);
		else zeilen.push([`${form === 'klein' ? n.toLowerCase() : n}: ${roh}`]);
		const kk = c.kundenLesen(zeilen, IDS).kunden[0];
		assert.deepEqual(kk.fehler, []);
		assert.deepEqual(kk.cfg[k], c.wert(art, roh, IDS).w);
	});
}
for (const [k, namen] of c.KUNDEN_FELDER.filter(([, , , vorgabe]) => vorgabe === undefined)) test(`Kunden-Blatt: Pflichtfeld ${namen[0]} fehlt → Fehler, inaktiv`, () => {
	const kk = c.kundenLesen([['# Kunde: test-shk'], ...Object.entries(basis).filter(([b]) => b !== k).map(([, z]) => [z])], IDS).kunden[0];
	assert.ok(kk.fehler.includes(`${namen[0]} fehlt`));
	assert.equal(kk.aktiv, false);
});
for (const [k, namen, art] of c.KUNDEN_FELDER) test(`Kunden-Blatt: ${namen[0]} doppelt → Fehler`, () => {
	const roh = BESONDERS[k] || BEISPIEL[art];
	const kk = c.kundenLesen([['# Kunde: test-shk'], ...Object.values(basis).map((z) => [z]), [`${namen[0]}: ${roh}`], [`${namen[0]}: ${roh}`]], IDS).kunden[0];
	assert.ok(kk.fehler.some((f) => f.endsWith(`${namen[0]} doppelt`)));
});

// ---------------------------------------------------------------- Kunden-Kürzel
for (const id of ['ab', 'mueller-shk', 'schmidt_elektro', 'dach-2027', 'a1', 'x'.repeat(41), 'fenster-bau-gmbh', '0test']) test(`Kürzel "${id}" gültig`, () => assert.equal(c.kundenLesen([[`# Kunde: ${id}`]], IDS).kunden[0].kunde_id, id));
for (const id of ['MUELLER-SHK', 'Mueller-Shk']) test(`Kürzel "${id}" wird klein geschrieben`, () => assert.equal(c.kundenLesen([[`# Kunde: ${id}`]], IDS).kunden[0].kunde_id, id.toLowerCase()));
for (const id of ['a', '-ab', '_ab', 'ab cd', 'müller', 'ab.cd', 'x'.repeat(42), 'ab/cd', 'ab@cd']) test(`Kürzel "${id}" ungültig`, () => {
	const r = c.kundenLesen([[`# Kunde: ${id}`]], IDS);
	assert.equal(r.kunden.length, 0);
	assert.ok(r.fehler[0].includes('Überschrift "# Kunde: <kürzel>" erwartet'));
});

// ---------------------------------------------------------------- begriffFinden mit den Wörtern aus dem Sheet
const WOERTER = ['Bitte um ein Angebot', 'Kostenvoranschlag', 'Was würde das kosten', 'Anfrage', ...h.ANGEBOT_ALLE, 'KVA', 'Nachtrag', 'Newsletter', 'Abmelden'];
const KONTEXT = {
	'am Anfang': [(w) => `${w} bitte`, true],
	'nach Leerzeichen': [(w) => `Hallo ${w} bitte`, true],
	'nach Satzzeichen': [(w) => `Hallo,${w}!`, true],
	'nach Zeilenumbruch': [(w) => `Hallo\n${w}`, true],
	'in Klammern': [(w) => `(${w})`, true],
	'mit Endung': [(w) => `${w}en`, true],
	'mitten im Wort': [(w) => `Vor${w.toLowerCase()}`, false],
	'nach Ziffer': [(w) => `2027${w.toLowerCase()}`, false],
};
for (const w of WOERTER) for (const [kn, [kf, soll]] of Object.entries(KONTEXT)) for (const [sn, sf] of [['normal', (x) => x], ['GROSS', (x) => x.toUpperCase()]]) {
	test(`begriffFinden: "${w}" ${kn} (${sn}) → ${soll ? 'Treffer' : 'kein Treffer'}`, () => assert.equal(h.a.begriffFinden(sf(kf(w)), [w]), soll ? w : ''));
}
