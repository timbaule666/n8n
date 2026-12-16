'use strict';
// IPS Angebotsüberwachung: Wer ist extern, wann wird eine gesendete Mail gemerkt, was wird gespeichert?
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');

const PROP = 'String {00020329-0000-0000-C000-000000000046} Name IPS-Angebot-ID';
const POSTFACH = 'angebote@firma.de';
const ANGEBOTE = { aktiv: true, tage: 3, anzahl: 1 };
const CFG = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' } };
const r = (address, name) => ({ emailAddress: { address, name } });
const mail = (extra = {}) => ({
	id: 'graph-1',
	conversationId: 'conv-1',
	internetMessageId: '<angebot-1@firma.de>',
	subject: 'Angebot Transport Köln – Bonn',
	sentDateTime: '2026-12-14T09:00:00Z',
	isDraft: false,
	toRecipients: [r('max@example.com', 'Max Muster')],
	ccRecipients: [],
	uniqueBody: { content: 'Guten Tag, anbei unser Angebot: 450,00 € netto.' },
	...extra,
});
const pruefen = (extra = {}, p = {}) => a.erfassungPruefen({ angebote: ANGEBOTE, postfach: POSTFACH, mail: mail(extra), anhaenge: [], vorhandene: [], propId: PROP, ...p });

// ---------------------------------------------------------------- externeEmpfaenger
test('extern: nur Empfänger mit anderer Domain als das Postfach', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('max@example.com', 'Max'), r('kollege@firma.de', 'Kollege')] }), POSTFACH);
	assert.deepEqual(e.an.map((x) => x.adresse), ['max@example.com']);
});

for (const intern of ['kollege@firma.de', 'Kollege@FIRMA.DE', '  chef@firma.de  ']) {
	test(`extern: "${intern.trim()}" gehört zur eigenen Firma`, () => {
		assert.deepEqual(a.externeEmpfaenger(mail({ toRecipients: [r(intern, 'X')] }), POSTFACH), { an: [], cc: [] });
	});
}

test('extern: Postfach-Domain in Großbuchstaben wird genauso erkannt', () => {
	assert.equal(a.externeEmpfaenger(mail({ toRecipients: [r('kollege@firma.de')] }), 'ANGEBOTE@FIRMA.DE').an.length, 0);
});

test('extern: Adressen werden klein geschrieben und getrimmt', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('  Max@Example.COM ', ' Max Muster ')] }), POSTFACH);
	assert.deepEqual(e.an, [{ adresse: 'max@example.com', name: 'Max Muster' }]);
});

test('extern: An und Cc bleiben getrennt', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('max@example.com')], ccRecipients: [r('einkauf@example.com')] }), POSTFACH);
	assert.deepEqual(e.an.map((x) => x.adresse), ['max@example.com']);
	assert.deepEqual(e.cc.map((x) => x.adresse), ['einkauf@example.com']);
});

test('extern: doppelte Adresse in An und Cc erscheint nur einmal (in An)', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('max@example.com')], ccRecipients: [r('MAX@example.com')] }), POSTFACH);
	assert.equal(e.an.length, 1);
	assert.equal(e.cc.length, 0);
});

test('extern: doppelte Adresse innerhalb von An erscheint nur einmal', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('max@example.com'), r('max@example.com')] }), POSTFACH);
	assert.equal(e.an.length, 1);
});

test('extern: Exchange-interne Adresse ohne @ wird übersprungen', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('/O=EXCHANGELABS/OU=EXCHANGE/CN=RECIPIENTS/CN=ABC')] }), POSTFACH);
	assert.equal(e.an.length, 0);
});

test('extern: Empfänger ohne Adresse wird übersprungen', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [{}, null, { emailAddress: {} }, r('max@example.com')] }), POSTFACH);
	assert.deepEqual(e.an.map((x) => x.adresse), ['max@example.com']);
});

test('extern: nur Cc extern wird erkannt', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('kollege@firma.de')], ccRecipients: [r('kunde@example.org')] }), POSTFACH);
	assert.deepEqual(e.cc.map((x) => x.adresse), ['kunde@example.org']);
});

test('extern: fehlende Mail liefert leere Listen', () => {
	assert.deepEqual(a.externeEmpfaenger(null, POSTFACH), { an: [], cc: [] });
	assert.deepEqual(a.externeEmpfaenger({}, POSTFACH), { an: [], cc: [] });
});

test('extern: Name fehlt → leerer Name', () => {
	assert.deepEqual(a.externeEmpfaenger(mail({ toRecipients: [r('max@example.com')] }), POSTFACH).an, [{ adresse: 'max@example.com', name: '' }]);
});

test('extern: mehrere externe Domains werden alle behalten', () => {
	const e = a.externeEmpfaenger(mail({ toRecipients: [r('a@example.com'), r('b@example.org'), r('c@example.net')] }), POSTFACH);
	assert.equal(e.an.length, 3);
});

// ---------------------------------------------------------------- istAgentenMail
test('Workflow-Mail: Kennung gesetzt → vom Workflow', () => {
	assert.equal(a.istAgentenMail({ singleValueExtendedProperties: [{ id: PROP, value: 'A-1' }] }, PROP), true);
});

test('Workflow-Mail: Kennung wird ohne Groß/Klein verglichen', () => {
	assert.equal(a.istAgentenMail({ singleValueExtendedProperties: [{ id: PROP.toLowerCase(), value: 'A-1' }] }, PROP), true);
});

test('Workflow-Mail: leerer Wert zählt nicht', () => {
	assert.equal(a.istAgentenMail({ singleValueExtendedProperties: [{ id: PROP, value: '  ' }] }, PROP), false);
});

test('Workflow-Mail: andere Eigenschaft zählt nicht', () => {
	assert.equal(a.istAgentenMail({ singleValueExtendedProperties: [{ id: 'String {x} Name Anderes', value: 'A-1' }] }, PROP), false);
});

test('Workflow-Mail: ohne Eigenschaften oder ohne Mail → nicht vom Workflow', () => {
	assert.equal(a.istAgentenMail({}, PROP), false);
	assert.equal(a.istAgentenMail(null, PROP), false);
	assert.equal(a.istAgentenMail({ singleValueExtendedProperties: [null] }, PROP), false);
});

// ---------------------------------------------------------------- erfassungPruefen
test('Erfassen: Angebot an Externen wird gemerkt', () => {
	const p = pruefen();
	assert.equal(p.erfassen, true);
	assert.equal(p.grund, 'angebot');
	assert.deepEqual(p.empfaenger.an.map((x) => x.adresse), ['max@example.com']);
});

test('Erfassen: ausgeschaltet → nichts', () => {
	assert.equal(pruefen({}, { angebote: null }).grund, 'aus');
});

test('Erfassen: ohne Mail → nichts', () => {
	assert.equal(a.erfassungPruefen({ angebote: ANGEBOTE, postfach: POSTFACH, mail: null }).grund, 'keine_mail');
});

test('Erfassen: Mail ohne Mailverlauf-Kennung → nichts', () => {
	assert.equal(pruefen({ conversationId: '' }).grund, 'keine_mail');
});

test('Erfassen: Entwurf wird nie gemerkt', () => {
	assert.equal(pruefen({ isDraft: true }).grund, 'entwurf');
});

test('Erfassen: eigener Nachfass-Entwurf (nach dem Senden) wird nicht erneut gemerkt', () => {
	assert.equal(pruefen({ singleValueExtendedProperties: [{ id: PROP, value: 'A-1' }] }).grund, 'vom_agenten');
});

test('Erfassen: Mail nur an Kollegen → nichts', () => {
	assert.equal(pruefen({ toRecipients: [r('kollege@firma.de')] }).grund, 'kein_externer_empfaenger');
});

test('Erfassen: zweites Angebot im selben Mailverlauf → nichts', () => {
	assert.equal(pruefen({}, { vorhandene: [{ id: 1 }] }).grund, 'schon_erfasst');
});

test('Erfassen: Mail an Externen ohne Angebot → nichts, mit Gründen', () => {
	const p = pruefen({ subject: 'Termin', uniqueBody: { content: 'Bis morgen.' } });
	assert.equal(p.grund, 'kein_angebot');
	assert.deepEqual(p.gruende, []);
});

test('Erfassen: nur der neue Teil zählt, zitiertes Angebot im Verlauf nicht', () => {
	const p = pruefen({ subject: 'AW: Termin', uniqueBody: { content: 'Danke, passt.' }, body: { content: 'Danke, passt. --- Unser Angebot: 450 € netto' } });
	assert.equal(p.grund, 'kein_angebot');
});

test('Erfassen: ohne uniqueBody wird der normale Text gelesen', () => {
	const p = pruefen({ uniqueBody: undefined, body: { content: 'Unser Angebot: 450 €' } });
	assert.equal(p.erfassen, true);
});

test('Erfassen: Angebots-Anhang reicht', () => {
	const p = pruefen({ subject: 'Unterlagen', uniqueBody: { content: 'Anbei.' } }, { anhaenge: [{ name: 'Angebot_12.pdf' }] });
	assert.equal(p.erfassen, true);
	assert.ok(p.gruende.includes('Angebots-Anhang'));
});

test('Erfassen: Reihenfolge – Entwurf wird vor der Workflow-Kennung geprüft', () => {
	assert.equal(pruefen({ isDraft: true, singleValueExtendedProperties: [{ id: PROP, value: 'A-1' }] }).grund, 'entwurf');
});

test('Erfassen: Reihenfolge – fehlender externer Empfänger vor "schon erfasst"', () => {
	assert.equal(pruefen({ toRecipients: [r('kollege@firma.de')] }, { vorhandene: [{ id: 1 }] }).grund, 'kein_externer_empfaenger');
});

test('Erfassen: Reihenfolge – "schon erfasst" vor der Angebotsprüfung', () => {
	assert.equal(pruefen({ uniqueBody: { content: 'Hallo' } }, { vorhandene: [{ id: 1 }] }).grund, 'schon_erfasst');
});

test('Erfassen: vorhandene = null wird wie leer behandelt', () => {
	assert.equal(pruefen({}, { vorhandene: null }).erfassen, true);
});

// ---------------------------------------------------------------- empfaengerLesen
test('Empfänger lesen: gültiges JSON', () => {
	const e = a.empfaengerLesen({ empfaenger: JSON.stringify({ an: [{ adresse: 'Max@Example.com', name: ' Max ' }], cc: [] }) });
	assert.deepEqual(e, { an: [{ adresse: 'max@example.com', name: 'Max' }], cc: [] });
});

test('Empfänger lesen: kaputtes JSON → leer', () => {
	assert.deepEqual(a.empfaengerLesen({ empfaenger: '{kaputt' }), { an: [], cc: [] });
});

test('Empfänger lesen: Feld fehlt → leer', () => {
	assert.deepEqual(a.empfaengerLesen({}), { an: [], cc: [] });
	assert.deepEqual(a.empfaengerLesen(null), { an: [], cc: [] });
});

test('Empfänger lesen: Einträge ohne @ werden verworfen', () => {
	const e = a.empfaengerLesen({ empfaenger: JSON.stringify({ an: [{ adresse: 'kein-at' }, { adresse: 'a@example.com' }], cc: [null] }) });
	assert.deepEqual(e.an.map((x) => x.adresse), ['a@example.com']);
	assert.deepEqual(e.cc, []);
});

test('Empfänger lesen: an/cc kein Array → leer', () => {
	assert.deepEqual(a.empfaengerLesen({ empfaenger: JSON.stringify({ an: 'x@example.com', cc: {} }) }), { an: [], cc: [] });
});

// ---------------------------------------------------------------- neueZeile
const neu = (m = mail()) => a.neueZeile({ kunde_id: 'test-kunde', mail: m, empfaenger: a.externeEmpfaenger(m, POSTFACH), angebote: ANGEBOTE, cfg: CFG, angebot_id: 'A-1' });

test('Neue Zeile: Grundwerte', () => {
	const z = neu();
	assert.equal(z.angebot_id, 'A-1');
	assert.equal(z.kunde_id, 'test-kunde');
	assert.equal(z.status, 'offen');
	assert.equal(z.nachfass_nr, 0);
	assert.equal(z.entwurf_id, '');
	assert.equal(z.grund, '');
	assert.equal(z.conversation_id, 'conv-1');
	assert.equal(z.angebot_message_id, '<angebot-1@firma.de>');
});

test('Neue Zeile: Fälligkeit nach 3 Tagen in den Geschäftszeiten', () => {
	const z = neu();
	assert.equal(z.gesendet_am, '2026-12-14T09:00:00.000Z');
	assert.equal(z.faellig_am, '2026-12-17T09:00:00.000Z');
});

test('Neue Zeile: Empfänger lassen sich wieder lesen', () => {
	const z = neu(mail({ ccRecipients: [r('einkauf@example.com', 'Einkauf')] }));
	assert.deepEqual(a.empfaengerLesen(z), { an: [{ adresse: 'max@example.com', name: 'Max Muster' }], cc: [{ adresse: 'einkauf@example.com', name: 'Einkauf' }] });
});

test('Neue Zeile: Betreff wird auf 200 Zeichen gekürzt', () => {
	assert.equal(neu(mail({ subject: 'x'.repeat(500) })).betreff.length, 200);
});

test('Neue Zeile: fehlender Betreff → leer', () => {
	assert.equal(neu(mail({ subject: undefined })).betreff, '');
});

test('Neue Zeile: Mailtext wird nie gespeichert (Datensparsamkeit)', () => {
	const z = neu(mail({ uniqueBody: { content: 'GEHEIMER-INHALT 450 €' } }));
	assert.ok(!JSON.stringify(z).includes('GEHEIMER-INHALT'));
});

test('Neue Zeile: ohne sentDateTime wird receivedDateTime genommen', () => {
	const z = neu(mail({ sentDateTime: undefined, receivedDateTime: '2026-12-15T10:00:00Z' }));
	assert.equal(z.gesendet_am, '2026-12-15T10:00:00.000Z');
});

test('Neue Zeile: fehlende internetMessageId → leer status offen', () => {
	const z = neu(mail({ internetMessageId: undefined }));
	assert.equal(z.angebot_message_id, '');
	assert.equal(z.status, 'offen');
});

test('Neue Zeile: hat genau die Spalten der Tabelle ips_angebote (ohne erledigt_am/loeschen_ab)', () => {
	assert.deepEqual(Object.keys(neu()).sort(), ['angebot_id', 'angebot_message_id', 'betreff', 'conversation_id', 'empfaenger', 'entwurf_id', 'faellig_am', 'gesendet_am', 'grund', 'kunde_id', 'nachfass_nr', 'status', 'vorgangs_id']);
});

// ---------------------------------------------------------------- erweiterte Erkennung (nur IPS)
const PALETTEN_MAIL = { subject: 'AW: Anfrage', uniqueBody: { content: 'Für ein Angebot benötigen wir noch die Maße der 4 Euro-Paletten.' } };

test('Erfassen erweitert: Rückfrage mit Euro-Paletten wird nicht gemerkt', () => {
	assert.equal(pruefen(PALETTEN_MAIL, { erweitert: true }).grund, 'kein_angebot');
});

test('Erfassen ohne "erweitert" (großer Agent): Verhalten wie bisher', () => {
	assert.equal(pruefen(PALETTEN_MAIL).erfassen, true);
});

test('Erfassen erweitert: Rechnung an Externen wird nicht gemerkt', () => {
	assert.equal(pruefen({ subject: 'Rechnung 4711', uniqueBody: { content: '450 € netto' } }, { erweitert: true }).grund, 'kein_angebot');
});

test('Erfassen erweitert: nur echtes true schaltet die Erweiterung ein', () => {
	assert.equal(pruefen(PALETTEN_MAIL, { erweitert: 'ja' }).erfassen, true);
});
