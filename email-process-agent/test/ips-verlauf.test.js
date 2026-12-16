'use strict';
// IPS Angebotsüberwachung: Verlauf auswerten – echte Antwort, Abwesenheitsnotiz, Unzustellbar-Meldung,
// interne Mails von Kollegen und selbst nachgefasste Angebote.
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');

const POSTFACH = 'angebote@firma.de';
const SEIT = '2026-12-14T09:00:00.000Z';
const NACH = '2026-12-15T10:00:00Z';
const r = (address) => ({ emailAddress: { address } });
const m = (von, extra = {}) => ({ from: r(von), receivedDateTime: NACH, isDraft: false, subject: 'AW: Angebot Transport', bodyPreview: 'Vielen Dank für das Angebot.', ...extra });
const werte = (messages) => a.verlaufAuswerten({ messages, postfach: POSTFACH, seit: SEIT });

// ---------------------------------------------------------------- Abwesenheitsnotizen
const AUTO_BETREFFS = [
	'Automatische Antwort: Angebot Transport',
	'Automatic reply: Angebot Transport',
	'AW: Automatische Antwort: Angebot',
	'Abwesenheitsnotiz: Angebot Transport',
	'Out of Office: Angebot',
	'Out of the office',
	'Autoreply: Angebot',
	'Auto-Reply: Angebot',
	'Réponse automatique : Offre',
	'Risposta automatica: Offerta',
	'RE: Abwesenheit bis 05.01.',
];
for (const subject of AUTO_BETREFFS) {
	test(`Abwesenheit: Betreff "${subject}" ist keine Antwort`, () => {
		assert.equal(a.istAutoAntwort({ subject }), true);
		assert.equal(werte([m('max@example.com', { subject })]).antwort, false);
	});
}

const AUTO_TEXTE = [
	'Diese Nachricht wurde automatisch erstellt. Ich bin ab dem 05.01. wieder erreichbar.',
	'Dies ist eine automatische Antwort. Ich bin im Urlaub.',
	'This is an automated message. I am out of the office.',
	'Automatically generated reply: I am on leave until Monday.',
];
for (const bodyPreview of AUTO_TEXTE) {
	test(`Abwesenheit: Textanfang "${bodyPreview.slice(0, 40)}" ist keine Antwort`, () => {
		assert.equal(werte([m('max@example.com', { subject: 'AW: Angebot', bodyPreview })]).antwort, false);
	});
}

const ECHTE = [
	['AW: Angebot Transport', 'Vielen Dank, wir nehmen das Angebot an.'],
	['RE: Angebot', 'Können Sie beim Preis noch etwas machen?'],
	['AW: Angebot', 'Ich bin nächste Woche im Urlaub, melde mich danach.'],
	['Frage zum Angebot', 'Gilt der Preis auch für 5 Paletten?'],
	['', 'Passt.'],
];
for (const [subject, bodyPreview] of ECHTE) {
	test(`Echte Antwort: "${bodyPreview.slice(0, 40)}" zählt`, () => {
		assert.equal(a.istAutoAntwort({ subject, bodyPreview }), false);
		assert.equal(werte([m('max@example.com', { subject, bodyPreview })]).antwort, true);
	});
}

test('Abwesenheit plus spätere echte Antwort → beantwortet', () => {
	const w = werte([m('max@example.com', { subject: 'Automatische Antwort: Angebot' }), m('max@example.com', { receivedDateTime: '2026-12-16T10:00:00Z' })]);
	assert.equal(w.antwort, true);
});

// ---------------------------------------------------------------- Unzustellbar
const NDR = [
	['postmaster@example.com', 'Unzustellbar: Angebot Transport'],
	['mailer-daemon@example.com', 'Mail delivery failed: returning message to sender'],
	['MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@firma.de', 'Undeliverable: Angebot Transport'],
	['postmaster@firma.de', 'Nicht zustellbar: Angebot'],
	['noreply@example.com', 'Delivery Status Notification (Failure)'],
	['system@example.com', 'Undelivered Mail Returned to Sender'],
	['postmaster@example.org', 'Returned mail: see transcript for details'],
];
for (const [von, subject] of NDR) {
	test(`Unzustellbar: "${subject.slice(0, 40)}" von ${von.split('@')[0].slice(0, 20)} → gemeldet, keine Antwort`, () => {
		assert.equal(a.istUnzustellbar({ from: r(von), subject }), true);
		const w = werte([m(von, { subject })]);
		assert.equal(w.unzustellbar, true);
		assert.equal(w.antwort, false);
	});
}

test('Unzustellbar: Absender postmaster reicht auch ohne passenden Betreff', () => {
	assert.equal(a.istUnzustellbar({ from: r('Postmaster@example.com'), subject: 'Info' }), true);
});

test('Unzustellbar: normale Antwort ist keine Unzustellbar-Meldung', () => {
	assert.equal(a.istUnzustellbar(m('max@example.com')), false);
});

test('Unzustellbar: Meldung vor dem Angebot zählt nicht', () => {
	assert.equal(werte([m('postmaster@example.com', { subject: 'Unzustellbar: alt', receivedDateTime: '2026-12-13T10:00:00Z' })]).unzustellbar, false);
});

test('Unzustellbar an einen Empfänger, Antwort vom anderen → beantwortet und unzustellbar', () => {
	const w = werte([m('postmaster@example.com', { subject: 'Unzustellbar: Angebot' }), m('einkauf@example.com')]);
	assert.equal(w.antwort, true);
	assert.equal(w.unzustellbar, true);
});

// ---------------------------------------------------------------- interne Mails
test('Intern: Mail eines Kollegen im Verlauf ist keine Antwort', () => {
	assert.equal(werte([m('kollege@firma.de', { toRecipients: [r('chef@firma.de')] })]).antwort, false);
});

test('Intern: Kollege in Großbuchstaben ist auch intern', () => {
	assert.equal(werte([m('Kollege@FIRMA.DE', { toRecipients: [r('chef@firma.de')] })]).antwort, false);
});

test('Intern: Exchange-interner Absender ohne @ ist keine Antwort', () => {
	assert.equal(werte([m('/O=EXCHANGELABS/OU=EXCHANGE/CN=RECIPIENTS/CN=ANGEBOTE')]).antwort, false);
});

test('Intern: eigenes Postfach ist keine Antwort', () => {
	assert.equal(werte([m(POSTFACH)]).antwort, false);
});

test('Intern: interne Mail ohne externen Empfänger zählt nicht als Nachfassen', () => {
	assert.equal(werte([m('kollege@firma.de', { toRecipients: [r('chef@firma.de')] })]).letzteEigene, null);
});

test('Extern: Mail von einer anderen Domain zählt als Antwort', () => {
	assert.equal(werte([m('max@example.com')]).antwort, true);
});

test('Extern: Subdomain der Kundenfirma zählt als Antwort', () => {
	assert.equal(werte([m('max@vertrieb.example.com')]).antwort, true);
});

// ---------------------------------------------------------------- selbst nachgefasst
test('Selbst nachgefasst: eigene Mail an den Kunden nach dem Angebot wird erkannt', () => {
	const w = werte([m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: '2026-12-15T11:00:00Z' })]);
	assert.equal(w.letzteEigene, '2026-12-15T11:00:00.000Z');
	assert.equal(w.antwort, false);
});

test('Selbst nachgefasst: Kollege schreibt den Kunden an (Cc) → zählt auch', () => {
	assert.equal(werte([m('kollege@firma.de', { toRecipients: [r('chef@firma.de')], ccRecipients: [r('max@example.com')] })]).letzteEigene, '2026-12-15T10:00:00.000Z');
});

test('Selbst nachgefasst: Exchange-interner Absender an den Kunden zählt', () => {
	assert.equal(werte([m('/O=EXCHANGELABS/CN=ANGEBOTE', { toRecipients: [r('max@example.com')] })]).letzteEigene, '2026-12-15T10:00:00.000Z');
});

test('Selbst nachgefasst: die neueste eigene Mail zählt', () => {
	const w = werte([
		m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: '2026-12-16T08:00:00Z' }),
		m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: '2026-12-15T08:00:00Z' }),
	]);
	assert.equal(w.letzteEigene, '2026-12-16T08:00:00.000Z');
});

test('Selbst nachgefasst: das Angebot selbst (gleiche Zeit) zählt nicht', () => {
	assert.equal(werte([m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: SEIT })]).letzteEigene, null);
});

test('Selbst nachgefasst: Mail eine Minute nach dem Angebot zählt nicht (z. B. Nachtrag Anhang)', () => {
	assert.equal(werte([m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: '2026-12-14T09:01:00Z' })]).letzteEigene, null);
});

test('Selbst nachgefasst: Entwurf zählt nicht', () => {
	assert.equal(werte([m(POSTFACH, { toRecipients: [r('max@example.com')], isDraft: true })]).letzteEigene, null);
});

test('Selbst nachgefasst: ohne receivedDateTime wird sentDateTime genommen', () => {
	assert.equal(werte([m(POSTFACH, { toRecipients: [r('max@example.com')], receivedDateTime: undefined, sentDateTime: '2026-12-15T12:00:00Z' })]).letzteEigene, '2026-12-15T12:00:00.000Z');
});

// ---------------------------------------------------------------- Randfälle
test('Verlauf: leer → nichts', () => {
	assert.deepEqual(werte([]), { antwort: false, unzustellbar: false, letzteEigene: null });
	assert.deepEqual(werte(null), { antwort: false, unzustellbar: false, letzteEigene: null });
});

test('Verlauf: ungültiger Versandzeitpunkt → nichts', () => {
	assert.deepEqual(a.verlaufAuswerten({ messages: [m('max@example.com')], postfach: POSTFACH, seit: 'kaputt' }), { antwort: false, unzustellbar: false, letzteEigene: null });
});

test('Verlauf: kaputte Einträge werden übersprungen', () => {
	assert.equal(werte([null, {}, { from: r('max@example.com') }]).antwort, false);
});

test('Verlauf: Antwort vor dem Angebot zählt nicht', () => {
	assert.equal(werte([m('max@example.com', { receivedDateTime: '2026-12-13T10:00:00Z' })]).antwort, false);
});

test('Verlauf: Entwurf von außen (z. B. geteilt) zählt nicht', () => {
	assert.equal(werte([m('max@example.com', { isDraft: true })]).antwort, false);
});

// ---------------------------------------------------------------- Karte "Angebot nicht zugestellt"
const ZEILE = { gesendet_am: '2026-12-14T09:00:00.000Z', betreff: 'Angebot Transport', empfaenger: JSON.stringify({ an: [{ adresse: 'max@example.com', name: 'Max Muster' }], cc: [] }) };

test('Unzustellbar-Karte: Titel rot, Text nach Vorgabe', () => {
	const k = a.unzustellbarKarte({ zeile: ZEILE, zone: 'Europe/Berlin' });
	assert.deepEqual({ text: k.body[0].text, color: k.body[0].color, weight: k.body[0].weight }, { text: 'Angebot nicht zugestellt', color: 'attention', weight: 'bolder' });
	assert.deepEqual(k.body.slice(1).map((b) => b.text), [
		'Das Angebot vom 14.12.2026 um 10:00 Uhr konnte nicht zugestellt werden.',
		'Empfänger: Max Muster max@example.com',
		'Betreff: Angebot Transport',
		'Bitte die Adresse prüfen und das Angebot erneut senden. Für dieses Angebot wird nicht nachgefasst.',
	]);
});

test('Unzustellbar-Karte: ohne Betreff fehlt die Zeile', () => {
	const k = a.unzustellbarKarte({ zeile: { ...ZEILE, betreff: '' } });
	assert.equal(k.body.length, 4);
});

test('Unzustellbar-Karte: keine Knöpfe (kein Entwurf)', () => {
	assert.equal(a.unzustellbarKarte({ zeile: ZEILE }).actions, undefined);
});

test('Unzustellbar-Karte: Adaptive Card 1.4, alles umbrechend', () => {
	const k = a.unzustellbarKarte({ zeile: ZEILE });
	assert.equal(k.version, '1.4');
	assert.ok(k.body.every((b) => b.wrap));
});

test('Unzustellbar-Karte: ungültige Daten → Striche', () => {
	assert.ok(a.unzustellbarKarte({ zeile: {} }).body[1].text.includes('vom – um –'));
});

// ---------------------------------------------------------------- großer Agent unverändert
test('Großer Agent: antwortErhalten zählt Abwesenheitsnotizen weiterhin (unverändert)', () => {
	assert.equal(a.antwortErhalten([m('max@example.com', { subject: 'Automatische Antwort: Angebot' })], POSTFACH, SEIT), true);
});
