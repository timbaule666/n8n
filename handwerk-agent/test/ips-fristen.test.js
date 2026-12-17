'use strict';
// IPS Angebotsüberwachung: Wann ist ein Angebot fällig? (src/angebote.js faelligAm)
// Regel: spätestens X Kalendertage nach dem Versand; liegt der Zeitpunkt außerhalb von–bis (Uhrzeit beim Kunden),
// wird er vorgezogen – nie nachts, nie später als nach X Tagen. Wochenenden zählen mit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { faelligAm } = require('../src/angebote');

const CFG = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' } };
const STUNDE = 3600000;
const TAG = 24 * STUNDE;

// ---------------------------------------------------------------- feste Beispiele
const BEISPIELE = [
	['10:00 Uhr bleibt 10:00 Uhr', '2026-12-14T09:00:00Z', 3, CFG, '2026-12-17T09:00:00.000Z'],
	['18:30 Uhr wird auf 17:00 desselben Tages vorgezogen', '2026-12-14T17:30:00Z', 3, CFG, '2026-12-17T16:00:00.000Z'],
	['06:00 Uhr wird auf 17:00 des Vortags vorgezogen', '2026-12-14T05:00:00Z', 3, CFG, '2026-12-16T16:00:00.000Z'],
	['genau 17:00 Uhr bleibt', '2026-12-14T16:00:00Z', 3, CFG, '2026-12-17T16:00:00.000Z'],
	['genau 08:00 Uhr bleibt', '2026-12-14T07:00:00Z', 3, CFG, '2026-12-17T07:00:00.000Z'],
	['17:01:30 Uhr wird auf 17:00:00 gesetzt (Sekunden weg)', '2026-12-14T16:01:30Z', 3, CFG, '2026-12-17T16:00:00.000Z'],
	['Sekunden in den Geschäftszeiten bleiben erhalten', '2026-12-14T09:00:30.500Z', 3, CFG, '2026-12-17T09:00:30.500Z'],
	['Wochenende zählt mit: Mittwoch + 3 Tage = Samstag', '2026-12-16T09:00:00Z', 3, CFG, '2026-12-19T09:00:00.000Z'],
	['1 Tag', '2026-12-14T09:00:00Z', 1, CFG, '2026-12-15T09:00:00.000Z'],
	['30 Tage (über den Jahreswechsel)', '2026-12-14T09:00:00Z', 30, CFG, '2027-01-13T09:00:00.000Z'],
	['Tage als Text "3" werden als Zahl gelesen', '2026-12-14T09:00:00Z', '3', CFG, '2026-12-17T09:00:00.000Z'],
	['eigene Geschäftszeiten 09:30–16:15: 17:00 wird 16:15', '2026-12-14T16:00:00Z', 3, { ...CFG, geschaeftszeiten: { von: '09:30', bis: '16:15' } }, '2026-12-17T15:15:00.000Z'],
	['eigene Geschäftszeiten 09:30–16:15: 09:00 wird 16:15 am Vortag', '2026-12-14T08:00:00Z', 3, { ...CFG, geschaeftszeiten: { von: '09:30', bis: '16:15' } }, '2026-12-16T15:15:00.000Z'],
	['ungültige Uhrzeiten → Standard 08:00–17:00', '2026-12-14T17:30:00Z', 3, { ...CFG, geschaeftszeiten: { von: '8 Uhr', bis: '25:00' } }, '2026-12-17T16:00:00.000Z'],
	['ohne Einstellungen → Berlin, 08:00–17:00', '2026-12-14T17:30:00Z', 3, null, '2026-12-17T16:00:00.000Z'],
	['andere Zeitzone (New York): 18:00 wird 17:00 Ortszeit', '2026-12-14T23:00:00Z', 1, { zeitzone: 'America/New_York', geschaeftszeiten: { von: '08:00', bis: '17:00' } }, '2026-12-15T22:00:00.000Z'],
	['Sommerzeit-Beginn: 10:00 Winterzeit wird 11:00 Sommerzeit (bleibt)', '2026-03-27T09:00:00Z', 3, CFG, '2026-03-30T09:00:00.000Z'],
	['Sommerzeit-Beginn: 16:30 Winterzeit wird 17:30 Sommerzeit → 17:00', '2026-03-27T15:30:00Z', 3, CFG, '2026-03-30T15:00:00.000Z'],
	['Sommerzeit-Ende: 08:30 Sommerzeit wird 07:30 Winterzeit → Vortag 17:00', '2026-10-23T06:30:00Z', 3, CFG, '2026-10-25T16:00:00.000Z'],
	['Start als Date-Objekt', new Date('2026-12-14T09:00:00Z'), 3, CFG, '2026-12-17T09:00:00.000Z'],
];
for (const [name, start, tage, cfg, erwartet] of BEISPIELE) {
	test(`Fälligkeit: ${name}`, () => {
		assert.equal(faelligAm(start, tage, cfg), erwartet);
	});
}

test('Fälligkeit: ungültiger Startzeitpunkt wirft einen Fehler', () => {
	assert.throws(() => faelligAm('kein Datum', 3, CFG), /Ungültiger Zeitpunkt/);
	assert.throws(() => faelligAm(undefined, 3, CFG), /Ungültiger Zeitpunkt/);
});

// ---------------------------------------------------------------- Regeln über ein Raster (jede Stunde einer Woche)
function pruefeRegeln(start, tage, cfg, spielraum) {
	const s = new Date(start).getTime();
	const f = new Date(faelligAm(start, tage, cfg)).getTime();
	const g = (cfg && cfg.geschaeftszeiten) || {};
	const [vh, vm] = (g.von || '08:00').split(':').map(Number);
	const [bh, bm] = (g.bis || '17:00').split(':').map(Number);
	const lokal = DateTime.fromMillis(f).setZone(cfg.zeitzone);
	const min = lokal.hour * 60 + lokal.minute;
	assert.ok(min >= vh * 60 + vm && min <= bh * 60 + bm, `außerhalb der Geschäftszeiten: ${lokal.toISO()} (Start ${new Date(s).toISOString()})`);
	assert.ok(f <= s + Number(tage) * TAG, `später als ${tage} Tage: Start ${new Date(s).toISOString()}`);
	assert.ok(f >= s + Number(tage) * TAG - spielraum, `zu weit vorgezogen: Start ${new Date(s).toISOString()}`);
	assert.ok(f > s, 'nicht nach dem Versand');
}

const WOCHE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
for (let tag = 0; tag < 7; tag++) {
	for (const tage of [1, 2, 3, 5, 14]) {
		test(`Regeln: Versand am ${WOCHE[tag]} (Dezember), ${tage} Tag(e), jede Stunde`, () => {
			for (let h = 0; h < 24; h++) {
				for (const m of [0, 37]) {
					const start = DateTime.fromObject({ year: 2026, month: 12, day: 14 + tag, hour: h, minute: m }, { zone: 'Europe/Berlin' }).toISO();
					// Größte Verschiebung: 07:59 → 17:00 am Vortag (knapp 15 Stunden).
					pruefeRegeln(start, tage, CFG, 15 * STUNDE);
				}
			}
		});
	}
}

for (const [monat, tag, name] of [[3, 23, 'Sommerzeit-Beginn'], [10, 19, 'Sommerzeit-Ende']]) {
	for (const tage of [1, 3, 7]) {
		test(`Regeln: Woche mit ${name}, ${tage} Tag(e), jede Stunde`, () => {
			for (let d = 0; d < 7; d++) {
				for (let h = 0; h < 24; h++) {
					const start = DateTime.fromObject({ year: 2026, month: monat, day: tag + d, hour: h, minute: 15 }, { zone: 'Europe/Berlin' }).toISO();
					// Zeitumstellung verschiebt um eine weitere Stunde.
					pruefeRegeln(start, tage, CFG, 16 * STUNDE);
				}
			}
		});
	}
}

for (const g of [{ von: '07:00', bis: '19:00' }, { von: '09:30', bis: '16:15' }, { von: '06:00', bis: '22:00' }, { von: '10:00', bis: '12:00' }]) {
	test(`Regeln: eigene Geschäftszeiten ${g.von}–${g.bis}, 3 Tage, jede Stunde`, () => {
		const cfg = { zeitzone: 'Europe/Berlin', geschaeftszeiten: g };
		for (let h = 0; h < 24; h++) {
			const start = DateTime.fromObject({ year: 2026, month: 12, day: 14, hour: h, minute: 20 }, { zone: 'Europe/Berlin' }).toISO();
			pruefeRegeln(start, 3, cfg, 24 * STUNDE);
		}
	});
}

for (const zone of ['Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'America/New_York']) {
	test(`Regeln: Zeitzone ${zone}, 3 Tage, jede Stunde`, () => {
		const cfg = { zeitzone: zone, geschaeftszeiten: { von: '08:00', bis: '17:00' } };
		for (let h = 0; h < 24; h++) {
			const start = DateTime.fromObject({ year: 2026, month: 12, day: 14, hour: h }, { zone }).toISO();
			pruefeRegeln(start, 3, cfg, 15 * STUNDE);
		}
	});
}
