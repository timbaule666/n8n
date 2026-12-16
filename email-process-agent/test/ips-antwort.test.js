'use strict';
// IPS Angebotsüberwachung: Kam eine Antwort? Was passiert mit dem Angebot? Wie geht es nach dem Nachfassen weiter?
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');

const POSTFACH = 'angebote@firma.de';
const SEIT = '2026-12-14T09:00:00.000Z';
const CFG = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { von: '08:00', bis: '17:00' } };
const m = (address, receivedDateTime, extra = {}) => ({ from: { emailAddress: { address } }, receivedDateTime, isDraft: false, ...extra });

// ---------------------------------------------------------------- antwortErhalten
const FAELLE = [
	['Antwort des Kunden nach dem Angebot', [m('max@example.com', '2026-12-15T10:00:00Z')], true],
	['Antwort vor dem Angebot zählt nicht', [m('max@example.com', '2026-12-13T10:00:00Z')], false],
	['Mail zur selben Sekunde wie das Angebot zählt nicht', [m('max@example.com', SEIT)], false],
	['eine Sekunde später zählt', [m('max@example.com', '2026-12-14T09:00:01Z')], true],
	['Mail aus dem eigenen Postfach zählt nicht', [m(POSTFACH, '2026-12-15T10:00:00Z')], false],
	['eigenes Postfach in Großbuchstaben zählt nicht', [m('ANGEBOTE@FIRMA.DE', '2026-12-15T10:00:00Z')], false],
	['Entwurf zählt nicht', [m('max@example.com', '2026-12-15T10:00:00Z', { isDraft: true })], false],
	['Mail ohne Absender zählt nicht', [{ receivedDateTime: '2026-12-15T10:00:00Z' }], false],
	['Mail mit ungültigem Datum zählt nicht', [m('max@example.com', 'gestern')], false],
	['leere Liste', [], false],
	['kaputte Einträge werden übersprungen', [null, undefined, {}], false],
	['eine passende unter mehreren reicht', [m(POSTFACH, '2026-12-15T10:00:00Z'), m('max@example.com', '2026-12-13T10:00:00Z'), m('einkauf@example.com', '2026-12-16T08:00:00Z')], true],
	['Antwort eines Kollegen im Verlauf zählt (jede fremde Adresse)', [m('kollege@firma.de', '2026-12-15T10:00:00Z')], true],
	['Antwort von einer anderen Person derselben Kundenfirma zählt', [m('chefin@example.com', '2026-12-15T10:00:00Z')], true],
];
for (const [name, mails, erwartet] of FAELLE) {
	test(`Antwort: ${name}`, () => {
		assert.equal(a.antwortErhalten(mails, POSTFACH, SEIT), erwartet);
	});
}

test('Antwort: Liste fehlt (null) → keine Antwort', () => {
	assert.equal(a.antwortErhalten(null, POSTFACH, SEIT), false);
});

// ---------------------------------------------------------------- entscheiden
const ANG = { aktiv: true, tage: 3, anzahl: 1 };
const offen = (extra = {}) => ({ status: 'offen', faellig_am: '2026-12-17T09:00:00.000Z', ...extra });
const JETZT = '2026-12-17T10:00:00.000Z';
const ENTSCHEIDUNGEN = [
	['offen, fällig, keine Antwort → nachfassen', { zeile: offen(), angebote: ANG, jetzt: JETZT, beantwortet: false }, 'nachfassen', 'faellig'],
	['offen, fällig, Antwort → abschließen', { zeile: offen(), angebote: ANG, jetzt: JETZT, beantwortet: true }, 'beantwortet', 'antwort'],
	['offen, noch nicht fällig, keine Antwort → warten', { zeile: offen(), angebote: ANG, jetzt: '2026-12-16T10:00:00.000Z', beantwortet: false }, 'warten', 'nicht_faellig'],
	['offen, noch nicht fällig, Antwort → trotzdem abschließen', { zeile: offen(), angebote: ANG, jetzt: '2026-12-16T10:00:00.000Z', beantwortet: true }, 'beantwortet', 'antwort'],
	['genau zur Fälligkeit → nachfassen', { zeile: offen(), angebote: ANG, jetzt: '2026-12-17T09:00:00.000Z', beantwortet: false }, 'nachfassen', 'faellig'],
	['schon beantwortet → nichts mehr tun', { zeile: offen({ status: 'beantwortet' }), angebote: ANG, jetzt: JETZT, beantwortet: false }, 'beenden', 'nicht_offen'],
	['schon nachgefasst → nichts mehr tun', { zeile: offen({ status: 'nachgefasst' }), angebote: ANG, jetzt: JETZT, beantwortet: false }, 'beenden', 'nicht_offen'],
	['beendet → nichts mehr tun', { zeile: offen({ status: 'beendet' }), angebote: ANG, jetzt: JETZT, beantwortet: true }, 'beenden', 'nicht_offen'],
	['ohne Status → nichts tun', { zeile: offen({ status: '' }), angebote: ANG, jetzt: JETZT, beantwortet: false }, 'beenden', 'nicht_offen'],
	['ohne Zeile → nichts tun', { zeile: null, angebote: ANG, jetzt: JETZT, beantwortet: false }, 'beenden', 'nicht_offen'],
	['Nachfassen ausgeschaltet → beenden', { zeile: offen(), angebote: null, jetzt: JETZT, beantwortet: false }, 'beenden', 'aus'],
	['Fälligkeit fehlt → sofort nachfassen', { zeile: offen({ faellig_am: '' }), angebote: ANG, jetzt: JETZT, beantwortet: false }, 'nachfassen', 'faellig'],
];
for (const [name, eingabe, weg, grund] of ENTSCHEIDUNGEN) {
	test(`Entscheiden: ${name}`, () => {
		assert.deepEqual(a.entscheiden(eingabe), { weg, grund });
	});
}

// ---------------------------------------------------------------- nachNachfassen
for (const anzahl of [1, 2, 3]) {
	for (let vorher = 0; vorher < anzahl; vorher++) {
		const nr = vorher + 1;
		const weiter = nr < anzahl;
		test(`Nach dem Nachfassen: Runde ${nr} von ${anzahl} → ${weiter ? 'bleibt offen, neue Fälligkeit' : 'nachgefasst, Abschluss'}`, () => {
			const z = a.nachNachfassen({ zeile: { nachfass_nr: vorher }, angebote: { tage: 3, anzahl }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z', entwurf_id: 'E-1', aufbewahrung_tage: 30 });
			assert.equal(z.nachfass_nr, nr);
			assert.equal(z.entwurf_id, 'E-1');
			if (weiter) {
				assert.equal(z.status, 'offen');
				assert.equal(z.faellig_am, '2026-12-20T09:00:00.000Z');
				assert.equal(z.erledigt_am, undefined);
			} else {
				assert.equal(z.status, 'nachgefasst');
				assert.equal(z.faellig_am, undefined);
				assert.equal(z.erledigt_am, '2026-12-17T09:00:00.000Z');
				assert.equal(z.loeschen_ab, '2027-01-16T09:00:00.000Z');
			}
		});
	}
}

test('Nach dem Nachfassen: fehlende Entwurf-ID → leer', () => {
	assert.equal(a.nachNachfassen({ zeile: {}, angebote: { tage: 3, anzahl: 1 }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z' }).entwurf_id, '');
});

test('Nach dem Nachfassen: fehlende Rundenzahl zählt als 0', () => {
	assert.equal(a.nachNachfassen({ zeile: { nachfass_nr: null }, angebote: { tage: 3, anzahl: 2 }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z' }).nachfass_nr, 1);
});

test('Nach dem Nachfassen: Rundenzahl als Text wird gezählt', () => {
	assert.equal(a.nachNachfassen({ zeile: { nachfass_nr: '1' }, angebote: { tage: 3, anzahl: 3 }, cfg: CFG, jetzt: '2026-12-17T09:00:00.000Z' }).nachfass_nr, 2);
});

test('Nach dem Nachfassen: neue Fälligkeit respektiert die Geschäftszeiten', () => {
	const z = a.nachNachfassen({ zeile: { nachfass_nr: 0 }, angebote: { tage: 3, anzahl: 2 }, cfg: CFG, jetzt: '2026-12-17T18:20:00.000Z' });
	assert.equal(z.faellig_am, '2026-12-20T16:00:00.000Z');
});

// ---------------------------------------------------------------- abschluss (Aufbewahrung)
const AUFBEWAHRUNG = [
	[30, 30], [1, 1], [7, 7], [90, 90], ['14', 14], [0, 30], [-5, 30], ['abc', 30], [null, 30], [undefined, 30],
];
for (const [eingabe, tage] of AUFBEWAHRUNG) {
	test(`Abschluss: Aufbewahrung ${JSON.stringify(eingabe)} → ${tage} Tage`, () => {
		const r = a.abschluss('2026-12-17T09:00:00.000Z', eingabe);
		assert.equal(r.erledigt_am, '2026-12-17T09:00:00.000Z');
		assert.equal(new Date(r.loeschen_ab).getTime() - new Date(r.erledigt_am).getTime(), tage * 86400000);
	});
}

test('Status-Werte sind fest und unveränderlich', () => {
	assert.deepEqual({ ...a.STATUS }, { OFFEN: 'offen', BEANTWORTET: 'beantwortet', NACHGEFASST: 'nachgefasst', BEENDET: 'beendet' });
	assert.ok(Object.isFrozen(a.STATUS));
});
