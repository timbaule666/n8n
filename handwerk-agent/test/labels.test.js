'use strict';
// Tests: Outlook-Labels (src/labels.js). Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const l = require('../src/labels');

test('namen: Vorgaben, Überschreiben aus dem Sheet, Kommas entfernt, Doppelte → Vorgabe', () => {
	assert.equal(l.namen({}).anfrage_vollstaendig, 'Anfrage – vollständig');
	const n = l.namen({ label_angebot_offen: 'AW: offen', label_dringend: 'Eilig, sofort', label_angebot_beantwortet: 'AW: offen' });
	assert.equal(n.angebot_offen, 'AW: offen');
	assert.equal(n.dringend, 'Eilig sofort');
	assert.equal(n.angebot_beantwortet, 'Angebot – beantwortet');
	assert.equal(Object.keys(n).length, 9);
});
test('anfrage: Status + Dringend, höchstens 2; fremdes Gewerk immer mit Bitte prüfen', () => {
	assert.deepEqual(l.anfrage({ art: 'antwort', dringend: true }), ['anfrage_vollstaendig', 'dringend']);
	assert.deepEqual(l.anfrage({ art: 'rueckfrage', dringend: false }), ['anfrage_rueckfrage']);
	assert.deepEqual(l.anfrage({ art: 'fremdes_gewerk', dringend: true }), ['fremdes_gewerk', 'pruefen']);
	assert.deepEqual(l.anfrage({ art: 'fremdes_gewerk', dringend: false }), ['fremdes_gewerk', 'pruefen']);
	assert.deepEqual(l.anfrage({ pruefen: true, dringend: true }), ['pruefen']);
});
test('angebot: beantwortet, unzustellbar, nachgefasst, sonst leer', () => {
	assert.equal(l.angebot({ status: 'beantwortet' }), 'angebot_beantwortet');
	assert.equal(l.angebot({ status: 'beendet', grund: 'unzustellbar' }), 'angebot_unzustellbar');
	assert.equal(l.angebot({ status: 'beendet', grund: 'angebots-mail nicht gefunden' }), '');
	assert.equal(l.angebot({ status: 'nachgefasst', nachgefasst: true }), 'angebot_nachgefasst');
	assert.equal(l.angebot({ status: 'offen' }), '');
});
test('kategorien: eigene bleiben, alte Agenten-Labels (auch Vorgaben nach Umbenennung) fliegen raus, max. 2 neue', () => {
	const cfg = { label_angebot_offen: 'AW: offen' };
	assert.deepEqual(l.kategorien(cfg, ['Privat', 'Angebot – offen', 'AW: offen', 'Dringend'], ['angebot_beantwortet']), ['Privat', 'Angebot – beantwortet']);
	assert.deepEqual(l.kategorien({}, null, ['anfrage_vollstaendig', 'dringend', 'pruefen']), ['Anfrage – vollständig', 'Dringend']);
	assert.deepEqual(l.kategorien({}, ['Privat', 'privat'], []), ['Privat', 'privat']);
	assert.deepEqual(l.kategorien({}, [], ['gibt_es_nicht']), []);
	assert.deepEqual(l.kategorien({}, ['dringend'], ['anfrage_rueckfrage']), ['Anfrage – Rückfrage']);
});
test('fehlende/alle: Farben je Label, Vergleich ohne Groß/Klein', () => {
	assert.equal(l.alle({}).length, 9);
	assert.deepEqual(l.alle({}).find((x) => x.schluessel === 'dringend'), { schluessel: 'dringend', displayName: 'Dringend', color: 'preset0' });
	assert.equal(l.fehlende({}, [{ displayName: 'DRINGEND' }]).length, 8);
	assert.equal(l.fehlende({}, null).length, 9);
	assert.ok(l.fehlende({}, []).every((x) => /^preset\d+$/.test(x.color) && Object.keys(x).length === 2));
});

// ================================================================ Verlauf aufräumen
const CFGV = { label_anfrage_rueckfrage: '', label_dringend: 'Eilt' };
test('verlaufZiele: ältere Mails verlieren Anfrage-Labels, eigene und Angebots-Labels bleiben', () => {
	const mails = [
		{ id: 'a', categories: ['Anfrage – Rückfrage', 'Kunde VIP'] },
		{ id: 'b', categories: ['Anfrage – vollständig'] },
		{ id: 'c', categories: ['Angebot – offen', 'Anfrage – Rückfrage'] },
		{ id: 'd', categories: ['Kunde VIP'] },
		{ id: 'neu', categories: ['Anfrage – vollständig'] },
	];
	assert.deepEqual(l.verlaufZiele(CFGV, mails, 'neu'), [
		{ id: 'a', categories: ['Kunde VIP'] },
		{ id: 'b', categories: [] },
		{ id: 'c', categories: ['Angebot – offen'] },
	]);
});
test('verlaufZiele: eigene Label-Namen aus dem Sheet und Standardnamen werden erkannt', () => {
	const z = l.verlaufZiele(CFGV, [{ id: 'x', categories: ['Eilt', 'Dringend', 'bitte prüfen', 'FREMDES GEWERK'] }], 'y');
	assert.deepEqual(z, [{ id: 'x', categories: [] }]);
});
test('verlaufZiele: leere oder kaputte Eingaben → keine Ziele', () => {
	for (const m of [null, undefined, [], [null], [{}], [{ id: '' }], 'x', [{ id: 'neu', categories: ['Anfrage – Rückfrage'] }]]) {
		assert.deepEqual(l.verlaufZiele(CFGV, m, 'neu'), [], JSON.stringify(m));
	}
});
for (const k of ['anfrage_rueckfrage', 'anfrage_vollstaendig', 'fremdes_gewerk', 'dringend', 'pruefen']) {
	for (const eigen of [[], ['Privat'], ['Privat', 'Rechnung']]) {
		test(`verlaufZiele: ${k} wird entfernt, eigene ${JSON.stringify(eigen)} bleiben`, () => {
			const z = l.verlaufZiele({}, [{ id: 'alt', categories: [...eigen, l.LABELS[k][0]] }], 'neu');
			assert.deepEqual(z, [{ id: 'alt', categories: eigen }]);
		});
	}
}
for (const k of ['angebot_offen', 'angebot_beantwortet', 'angebot_nachgefasst', 'angebot_unzustellbar']) {
	test(`verlaufZiele: ${k} bleibt unangetastet`, () => {
		assert.deepEqual(l.verlaufZiele({}, [{ id: 'alt', categories: [l.LABELS[k][0]] }], 'neu'), []);
	});
}
