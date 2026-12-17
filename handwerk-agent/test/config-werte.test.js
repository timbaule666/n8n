'use strict';
// Testreihe: Einstellungswerte aus dem Blatt "Kunden" (config.wert und Bereichsprüfung über kundenLesen).
// Vollständige Durchläufe für Uhrzeiten, Arbeitstage, freie Tage, Zahlenbereiche. Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');
const { c } = h;

const p2 = (n) => String(n).padStart(2, '0');
const ok = (art, roh, soll, ids) => test(`wert ${art}: "${roh}" → ${JSON.stringify(soll)}`, () => assert.deepEqual(c.wert(art, roh, ids), { ok: true, w: soll }));
const nein = (art, roh, ids) => test(`wert ${art}: "${roh}" ungültig`, () => assert.equal(c.wert(art, roh, ids).ok, false));

// ---------------------------------------------------------------- Uhrzeit
for (let s = 0; s < 24; s++) for (let m = 0; m < 60; m += 5) ok('uhrzeit', `${p2(s)}:${p2(m)}`, `${p2(s)}:${p2(m)}`);
for (let s = 0; s < 10; s++) for (let m = 0; m < 60; m += 5) ok('uhrzeit', `${s}:${p2(m)}`, `0${s}:${p2(m)}`);
for (let s = 0; s < 24; s++) ok('uhrzeit', `${p2(s)}:30 Uhr`, `${p2(s)}:30`);
for (let s = 24; s < 30; s++) nein('uhrzeit', `${s}:00`);
for (let m = 60; m < 66; m++) nein('uhrzeit', `08:${m}`);
for (const x of ['', '8', '0800', '8.00', '08-00', 'acht', '08:0', ':30', '08:00:00', '7 Uhr']) nein('uhrzeit', x);

// ---------------------------------------------------------------- Arbeitstage
for (let a = 1; a <= 7; a++) for (let b = 1; b <= 7; b++) {
	if (a <= b) {
		const soll = Array.from({ length: b - a + 1 }, (_, i) => a + i);
		ok('tage', `${a}-${b}`, soll);
		ok('tage', `${a} – ${b}`, soll);
	} else nein('tage', `${a}-${b}`);
}
for (const t of h.teilmengen([1, 2, 3, 4, 5, 6, 7]).filter((x) => x.length)) {
	const rueck = [...t].reverse();
	ok('tage', rueck.join(','), t);
	ok('tage', rueck.join('; '), t);
}
for (const x of ['0', '8', '1,8', 'Mo-Fr', '1-', '-5', 'a', '1,,x']) nein('tage', x);
ok('tage', '1,1,2,2', [1, 2]);

// ---------------------------------------------------------------- Freie Tage (jeder echte Tag 2027 als MM-TT, Monatserste mit Jahr)
const tage2027 = [];
for (let d = new Date(Date.UTC(2027, 0, 1)); d.getUTCFullYear() === 2027; d = new Date(d.getTime() + 86400000)) tage2027.push(`${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`);
for (const t of tage2027) ok('liste', t, [t]);
for (let mo = 1; mo <= 12; mo++) ok('liste', `2027-${p2(mo)}-01, 12-24;12-31`, [`2027-${p2(mo)}-01`, '12-24', '12-31']);
for (const x of ['13-01', '00-10', '12-32', '12-00', '2027-13-01', '24.12.', 'Weihnachten', '12/24', '1-5']) nein('liste', x);

// ---------------------------------------------------------------- Zahl, Ja/Nein, Auswahlfelder
for (let n = 0; n <= 60; n++) ok('zahl', String(n), n);
for (const [roh, soll] of [['1.000', 1000], ['2,5', 2.5], ['10.000', 10000], ['0,5', 0.5], [' 7 ', 7], ['-3', -3]]) ok('zahl', roh, soll);
for (const x of ['', 'drei', '3 Tage', 'x1']) nein('zahl', x);
for (const t of ['ja', 'j', 'yes', 'true', '1', 'x']) for (const v of [t, t.toUpperCase()]) ok('janein', v, true);
for (const t of ['nein', 'n', 'no', 'false', '0']) for (const v of [t, t.toUpperCase()]) ok('janein', v, false);
for (const x of ['', 'vielleicht', 'jaa', '2', 'aktiv']) nein('janein', x);
for (const b of h.c.BUNDESLAENDER) for (const v of [b, b.toLowerCase(), `${b[0]}${b[1].toLowerCase()}`]) ok('bundesland', v, b);
ok('bundesland', '', '');
for (const x of ['XX', 'Bayern', 'B', 'DE', 'NRW']) nein('bundesland', x);
for (const [roh, soll] of [['de', 'de'], ['DE', 'de'], ['en', 'en'], ['En', 'en']]) ok('sprache', roh, soll);
for (const x of ['fr', 'deutsch', '']) nein('sprache', x);
for (const [roh, soll] of [['Sie', 'Sie'], ['sie', 'Sie'], ['SIE', 'Sie'], ['Du', 'Du'], ['du', 'Du'], ['DU', 'Du']]) ok('anrede', roh, soll);
for (const x of ['Ihr', 'Herr', '']) nein('anrede', x);
for (const [roh, soll] of [['Werktage', 'werktage'], ['werktag', 'werktage'], ['Kalendertage', 'kalendertage'], ['kalendertag', 'kalendertage']]) ok('fristart', roh, soll);
for (const x of ['Tage', 'Arbeitstage', '']) nein('fristart', x);

// ---------------------------------------------------------------- Gewerk (gegen die Gewerke im Blatt Regeln)
const IDS = h.GEWERKE.map((g) => g.toLowerCase());
for (const g of h.GEWERKE) for (const v of [g, g.toLowerCase(), g.toUpperCase(), ` ${g} `]) ok('gewerk', v, g.toLowerCase(), IDS);
for (const x of ['Alle Gewerke', 'alle', 'Maler', 'Tischler', '']) nein('gewerk', x, IDS);

// ---------------------------------------------------------------- Bereiche (über kundenLesen, wie im Sheet)
function feld(name, wert) {
	const k = h.c.kundenLesen(h.spalte(['# Kunde: test-shk', 'Firmenname: Test', 'Gewerk: SHK', 'Postfach: a@test-shk.example', `${name}: ${wert}`]), IDS).kunden[0];
	return k;
}
const bereich = (name, schluessel, von, bis, pruefVon, pruefBis) => {
	for (let n = pruefVon; n <= pruefBis; n++) {
		const gueltig = n >= von && n <= bis;
		test(`Kunden-Blatt ${name}: ${n} ${gueltig ? 'gültig' : 'ungültig'}`, () => {
			const k = feld(name, n);
			if (gueltig) {
				assert.deepEqual(k.fehler, []);
				assert.equal(k.cfg[schluessel], n);
			} else {
				assert.ok(k.fehler.some((f) => f.includes(`${name} ungültig`)), k.fehler.join(';'));
				assert.equal(k.aktiv, false);
			}
		});
	}
};
bereich('Nachfassen nach Tagen', 'nachfassen_tage', 1, 30, 0, 35);
bereich('Anzahl Nachfass-Entwürfe', 'nachfassen_anzahl', 1, 3, 0, 6);
bereich('Aufbewahrung Tage', 'aufbewahrung_tage', 1, 365, 0, 370);
