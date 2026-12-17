'use strict';
// IPS Angebotsüberwachung – Fristen, Teil 2: faelligAm über viele Tage, Uhrzeiten, Geschäftszeiten und Zeitzonen.
// Geprüft werden feste Regeln: nie später als nach X Tagen, höchstens einen Tag früher, immer innerhalb von–bis.
const test = require('node:test');
const assert = require('node:assert/strict');
const { faelligAm, nachNachfassen, abschluss, entscheiden, STATUS } = require('../src/angebote');

const TAG = 86400000;
const lokal = (iso, zone) => {
	const teile = new Intl.DateTimeFormat('de-DE', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
	const h = Number(teile.find((p) => p.type === 'hour').value) % 24;
	const m = Number(teile.find((p) => p.type === 'minute').value);
	return h * 60 + m;
};
const minuten = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

function regeln(start, tage, cfg) {
	const zone = (cfg && cfg.zeitzone) || 'Europe/Berlin';
	const g = (cfg && cfg.geschaeftszeiten) || {};
	const von = minuten(g.von || '08:00');
	const bis = minuten(g.bis || '17:00');
	const f = faelligAm(start, tage, cfg);
	const ziel = new Date(start).getTime() + tage * TAG;
	const t = new Date(f).getTime();
	assert.ok(t <= ziel, `später als ${tage} Tage: ${f}`);
	assert.ok(t > ziel - TAG, `mehr als einen Tag früher: ${f}`);
	const l = lokal(f, zone);
	assert.ok(l >= von && l <= bis, `außerhalb ${g.von || '08:00'}–${g.bis || '17:00'}: ${f} (${l})`);
	return f;
}

// ---------------------------------------------------------------- Standard (08–17 Uhr, Berlin), 1–30 Tage × Uhrzeiten
const STARTS = ['2026-12-14T06:30:00.000Z', '2026-12-14T09:00:00.000Z', '2026-12-14T15:45:00.000Z', '2026-12-14T21:10:00.000Z'];
const CFG = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' } };
for (let tage = 1; tage <= 30; tage++) {
	for (const s of STARTS) {
		test(`Frist: ${tage} Tag(e) ab ${s.slice(11, 16)} UTC → spätestens nach ${tage} Tagen, 08–17 Uhr`, () => {
			regeln(s, tage, CFG);
		});
	}
}

// ---------------------------------------------------------------- eigene Geschäftszeiten
const ZEITEN = [['07:00', '16:00'], ['06:30', '18:30'], ['09:00', '12:00'], ['10:00', '22:00'], ['00:00', '23:59'], ['08:15', '17:45']];
const STARTS2 = ['2026-03-02T05:00:00.000Z', '2026-03-02T11:00:00.000Z', '2026-03-02T19:00:00.000Z', '2026-07-15T23:30:00.000Z', '2026-10-20T13:00:00.000Z'];
for (const [von, bis] of ZEITEN) {
	for (const s of STARTS2) {
		test(`Frist: Geschäftszeit ${von}–${bis}, Start ${s.slice(0, 16)} → Regeln eingehalten`, () => {
			regeln(s, 3, { zeitzone: 'Europe/Berlin', geschaeftszeiten: { von, bis } });
		});
	}
}

// ---------------------------------------------------------------- andere Zeitzonen
const ZONEN = ['Europe/London', 'America/New_York', 'Asia/Tokyo', 'Europe/Vienna', 'Europe/Zurich'];
for (const zone of ZONEN) {
	for (const s of ['2026-12-14T02:00:00.000Z', '2026-12-14T12:00:00.000Z', '2026-12-14T22:00:00.000Z']) {
		test(`Frist: Zeitzone ${zone}, Start ${s.slice(11, 16)} UTC → 08–17 Uhr Ortszeit`, () => {
			regeln(s, 3, { zeitzone: zone });
		});
	}
}

// ---------------------------------------------------------------- Sommer-/Winterzeit
for (const s of ['2026-03-27T16:00:00.000Z', '2026-03-28T07:00:00.000Z', '2026-10-23T16:00:00.000Z', '2026-10-24T05:00:00.000Z', '2026-03-29T00:30:00.000Z', '2026-10-25T00:30:00.000Z']) {
	test(`Frist: Zeitumstellung, Start ${s} → Regeln eingehalten`, () => {
		regeln(s, 2, CFG);
	});
}

// ---------------------------------------------------------------- feste Beispiele
const BEISPIELE = [
	['2026-12-14T09:00:00.000Z', 3, '2026-12-17T09:00:00.000Z'], // 10:00 Ortszeit → bleibt
	['2026-12-14T17:00:00.000Z', 3, '2026-12-17T16:00:00.000Z'], // 18:00 → 17:00 desselben Tages
	['2026-12-14T05:00:00.000Z', 3, '2026-12-16T16:00:00.000Z'], // 06:00 → 17:00 am Vortag
	['2026-12-14T16:00:00.000Z', 1, '2026-12-15T16:00:00.000Z'], // 17:00 genau → bleibt
	['2026-12-14T07:00:00.000Z', 1, '2026-12-15T07:00:00.000Z'], // 08:00 genau → bleibt
	['2026-12-14T06:59:00.000Z', 1, '2026-12-14T16:00:00.000Z'], // 07:59 → Vortag 17:00
	['2026-12-14T16:01:00.000Z', 1, '2026-12-15T16:00:00.000Z'], // 17:01 → 17:00
	['2026-12-18T10:00:00.000Z', 1, '2026-12-19T10:00:00.000Z'], // Samstag zählt mit
	['2026-12-19T10:00:00.000Z', 1, '2026-12-20T10:00:00.000Z'], // Sonntag zählt mit
	['2026-12-31T10:00:00.000Z', 1, '2027-01-01T10:00:00.000Z'], // Jahreswechsel
];
for (const [s, tage, erwartet] of BEISPIELE) {
	test(`Frist: Beispiel ${s} + ${tage} → ${erwartet}`, () => {
		assert.equal(faelligAm(s, tage, CFG), erwartet);
	});
}

// ---------------------------------------------------------------- ungültige Eingaben
test('Frist: null wird wie 1970 gelesen (JavaScript-Date); im Workflow kommt nie null an, weil vorher immer ein Datum gesetzt wird', () => {
	assert.ok(faelligAm(null, 3, CFG).startsWith('1970-01-0'));
});
for (const s of ['', 'kaputt', undefined, '2026-13-45']) {
	test(`Frist: ungültiger Start ${JSON.stringify(s)} → Fehler`, () => {
		assert.throws(() => faelligAm(s, 3, CFG), /Ungültiger Zeitpunkt/);
	});
}
for (const [von, bis] of [['8', '17'], ['25:00', '17:00'], ['08:00', '17:60'], ['', ''], ['abc', 'def']]) {
	test(`Frist: ungültige Geschäftszeit "${von}"–"${bis}" → Standard 08–17 Uhr`, () => {
		const f = faelligAm('2026-12-14T05:00:00.000Z', 3, { zeitzone: 'Europe/Berlin', geschaeftszeiten: { von, bis } });
		const l = lokal(f, 'Europe/Berlin');
		assert.ok(l >= 8 * 60 && l <= 17 * 60);
	});
}
test('Frist: ohne cfg → Berlin, 08–17 Uhr', () => {
	regeln('2026-12-14T21:00:00.000Z', 3, undefined);
});

// ---------------------------------------------------------------- Runden nach dem Nachfassen
for (let anzahl = 1; anzahl <= 3; anzahl++) {
	for (let nr = 0; nr < anzahl; nr++) {
		test(`Runde: anzahl ${anzahl}, bisher ${nr} → ${nr + 1 < anzahl ? 'weiter offen mit neuer Frist' : 'nachgefasst und abgeschlossen'}`, () => {
			const z = nachNachfassen({ zeile: { nachfass_nr: nr }, angebote: { tage: 3, anzahl }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z', entwurf_id: 'E-1', aufbewahrung_tage: 30 });
			assert.equal(z.nachfass_nr, nr + 1);
			assert.equal(z.entwurf_id, 'E-1');
			if (nr + 1 < anzahl) {
				assert.equal(z.status, STATUS.OFFEN);
				assert.equal(z.faellig_am, faelligAm('2026-12-17T09:00:00.000Z', 3, CFG));
				assert.equal(z.erledigt_am, undefined);
			} else {
				assert.equal(z.status, STATUS.NACHGEFASST);
				assert.equal(z.faellig_am, undefined);
				assert.equal(z.erledigt_am, '2026-12-17T09:00:00.000Z');
			}
		});
	}
}
test('Runde: ohne Entwurf-ID → leerer Text', () => {
	assert.equal(nachNachfassen({ zeile: {}, angebote: { tage: 3, anzahl: 1 }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z' }).entwurf_id, '');
});

// ---------------------------------------------------------------- Aufbewahrung
for (const [tage, erwartet] of [[30, '2027-01-16T09:00:00.000Z'], [1, '2026-12-18T09:00:00.000Z'], [7, '2026-12-24T09:00:00.000Z'], [90, '2027-03-17T09:00:00.000Z'], [365, '2027-12-17T09:00:00.000Z'], [0, '2027-01-16T09:00:00.000Z'], [-5, '2027-01-16T09:00:00.000Z'], ['abc', '2027-01-16T09:00:00.000Z'], [undefined, '2027-01-16T09:00:00.000Z'], ['14', '2026-12-31T09:00:00.000Z']]) {
	test(`Aufbewahrung: ${JSON.stringify(tage)} Tage → löschen ab ${erwartet}`, () => {
		const a = abschluss('2026-12-17T09:00:00.000Z', tage);
		assert.equal(a.erledigt_am, '2026-12-17T09:00:00.000Z');
		assert.equal(a.loeschen_ab, erwartet);
	});
}

// ---------------------------------------------------------------- Entscheidung je Zustand
const FAELLIG = '2026-12-17T09:00:00.000Z';
const FAELLE = [
	[{ status: 'offen', faellig_am: FAELLIG }, true, '2026-12-17T10:00:00.000Z', 'beantwortet'],
	[{ status: 'offen', faellig_am: FAELLIG }, false, '2026-12-17T10:00:00.000Z', 'nachfassen'],
	[{ status: 'offen', faellig_am: FAELLIG }, false, '2026-12-17T09:00:00.000Z', 'nachfassen'],
	[{ status: 'offen', faellig_am: FAELLIG }, false, '2026-12-17T08:59:00.000Z', 'warten'],
	[{ status: 'offen', faellig_am: FAELLIG }, true, '2026-12-16T00:00:00.000Z', 'beantwortet'],
	[{ status: 'beantwortet', faellig_am: FAELLIG }, false, '2026-12-17T10:00:00.000Z', 'beenden'],
	[{ status: 'nachgefasst', faellig_am: FAELLIG }, false, '2026-12-17T10:00:00.000Z', 'beenden'],
	[{ status: 'beendet', faellig_am: FAELLIG }, true, '2026-12-17T10:00:00.000Z', 'beenden'],
	[null, false, '2026-12-17T10:00:00.000Z', 'beenden'],
];
for (const [zeile, beantwortet, jetzt, weg] of FAELLE) {
	test(`Entscheidung: ${zeile ? zeile.status : 'keine Zeile'}, Antwort ${beantwortet}, jetzt ${jetzt.slice(5, 16)} → ${weg}`, () => {
		assert.equal(entscheiden({ zeile, angebote: { tage: 3, anzahl: 1 }, jetzt, beantwortet }).weg, weg);
	});
}
test('Entscheidung: Nachfassen ausgeschaltet → beenden', () => {
	assert.deepEqual(entscheiden({ zeile: { status: 'offen', faellig_am: FAELLIG }, angebote: null, jetzt: FAELLIG, beantwortet: false }), { weg: 'beenden', grund: 'aus' });
});
