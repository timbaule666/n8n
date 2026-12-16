'use strict';
// IPS Angebotsüberwachung – Verlauf, Teil 2: Abwesenheitsnotizen, Unzustellbar-Meldungen und die Auswertung des
// Mailverlaufs (verlaufAuswerten) als Tabellen und Kombinationen. Nur erfundene Adressen (example.com / firma.de).
const test = require('node:test');
const assert = require('node:assert/strict');
const { istAutoAntwort, istUnzustellbar, verlaufAuswerten } = require('../src/angebote');

// ---------------------------------------------------------------- Abwesenheitsnotizen am Betreff
const AUTO = ['Automatische Antwort: Angebot', 'Automatic reply: Offer', 'Auto-Reply: Transport', 'Autoreply', 'Abwesenheitsnotiz', 'Abwesenheit bis 05.01.', 'Out of Office', 'Out of the office: Max', 'Réponse automatique', 'Risposta automatica', 'Respuesta automática', 'Auto reply: Anfrage'];
const PRAEFIXE = ['', 'AW: ', 'RE: ', 'WG: ', 'FW: ', 'Fwd: ', 'AW: AW: '];
for (const s of AUTO) {
	for (const p of PRAEFIXE) {
		test(`Auto-Antwort: Betreff "${p}${s}" → automatisch`, () => {
			assert.equal(istAutoAntwort({ subject: `${p}${s}` }), true);
		});
	}
}

const AUTO_TEXT = [
	'Diese Nachricht wurde automatisch erstellt.',
	'Diese Nachricht wurde automatisch versendet, bitte nicht antworten.',
	'Automatisch generiert vom Ticketsystem',
	'Automatische Antwort: Ich bin nicht im Büro.',
	'Automatische Benachrichtigung zu Ihrer Anfrage',
	'This is an automated message.',
	'Automatically generated reply',
	'Auto-reply: I am travelling.',
];
for (const t of AUTO_TEXT) {
	test(`Auto-Antwort: Textanfang "${t.slice(0, 40)}" → automatisch`, () => {
		assert.equal(istAutoAntwort({ subject: 'AW: Angebot', bodyPreview: t }), true);
	});
}

const KEIN_AUTO = [
	['AW: Angebot Transport', 'Danke, passt so.'],
	['RE: Offer', 'We accept your offer.'],
	['Rückfrage zum Angebot', 'Gilt der Preis auch für 20 Paletten?'],
	['AW: Termin', 'Ich bin morgen wieder im Büro.'],
	['Bestellung', 'Hiermit bestellen wir.'],
	['AW: Preis', 'Zu teuer, leider.'],
	['Antwort', 'Wir melden uns nächste Woche.'],
	['RE: quotation', 'Please call me.'],
	['AW: Angebot', ''],
	['', 'Bitte um Rückruf.'],
	['Auftrag', 'Bitte starten Sie am Montag.'],
	['AW: Angebot', 'Ich bin bis Freitag unterwegs, antworte aber gern.'],
];
for (const [s, t] of KEIN_AUTO) {
	test(`Keine Auto-Antwort: "${s}" / "${t.slice(0, 30)}"`, () => {
		assert.equal(istAutoAntwort({ subject: s, bodyPreview: t }), false);
	});
}
test('Auto-Antwort: null/undefined → false', () => {
	assert.equal(istAutoAntwort(null), false);
	assert.equal(istAutoAntwort(undefined), false);
	assert.equal(istAutoAntwort({}), false);
});

// ---------------------------------------------------------------- Unzustellbar-Meldungen
const NDR_ABSENDER = ['postmaster@example.com', 'MAILER-DAEMON@example.com', 'MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@firma.de', 'microsoftexchange@firma.de', 'Postmaster@mail.example.org'];
for (const a of NDR_ABSENDER) {
	test(`Unzustellbar: Absender ${a.replace(/^[^@]+/, (x) => x.slice(0, 18))} → NDR`, () => {
		assert.equal(istUnzustellbar({ from: { emailAddress: { address: a } }, subject: 'Info' }), true);
	});
}
const NDR_BETREFF = ['Unzustellbar: Angebot Transport', 'Nicht zustellbar: Offer', 'Undeliverable: Angebot', 'Undelivered Mail Returned to Sender', 'Delivery Status Notification (Failure)', 'Mail delivery failed: returning message', 'Delivery has failed to these recipients', 'Returned mail: see transcript', 'failure notice'];
for (const s of NDR_BETREFF) {
	test(`Unzustellbar: Betreff "${s}" → NDR`, () => {
		assert.equal(istUnzustellbar({ from: { emailAddress: { address: 'info@example.com' } }, subject: s }), true);
	});
	test(`Unzustellbar: Betreff "${s.toUpperCase()}" (Großschrift, Leerzeichen davor) → NDR`, () => {
		assert.equal(istUnzustellbar({ subject: `  ${s.toUpperCase()}` }), true);
	});
}
const KEIN_NDR = ['AW: Unzustellbar: Angebot', 'Frage zur Zustellung', 'Zustellung morgen', 'Delivery Status Notification (Delay)', 'Lieferstatus', 'RE: failure notice', 'Angebot', 'Postmaster-Frage', 'Rückläufer?', 'Mail delivered'];
for (const s of KEIN_NDR) {
	test(`Kein NDR: Betreff "${s}" von normalem Absender`, () => {
		assert.equal(istUnzustellbar({ from: { emailAddress: { address: 'max@example.com' } }, subject: s }), false);
	});
}
test('Kein NDR: null/leer → false', () => {
	assert.equal(istUnzustellbar(null), false);
	assert.equal(istUnzustellbar({}), false);
});

// ---------------------------------------------------------------- verlaufAuswerten: einzelne Mailarten
const POSTFACH = 'angebote@firma.de';
const SEIT = '2026-12-14T09:00:00.000Z';
const nach = (min) => new Date(new Date(SEIT).getTime() + min * 60000).toISOString();
const ARTEN = {
	antwort: { m: (t) => ({ from: { emailAddress: { address: 'max@example.com' } }, receivedDateTime: nach(t), subject: 'AW: Angebot' }), erwartet: { antwort: true, unzustellbar: false, eigene: false } },
	auto: { m: (t) => ({ from: { emailAddress: { address: 'max@example.com' } }, receivedDateTime: nach(t), subject: 'Automatische Antwort: Angebot' }), erwartet: { antwort: false, unzustellbar: false, eigene: false } },
	ndr: { m: (t) => ({ from: { emailAddress: { address: 'postmaster@example.com' } }, receivedDateTime: nach(t), subject: 'Unzustellbar: Angebot' }), erwartet: { antwort: false, unzustellbar: true, eigene: false } },
	eigeneNachAussen: { m: (t) => ({ from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: nach(t), toRecipients: [{ emailAddress: { address: 'max@example.com' } }] }), erwartet: { antwort: false, unzustellbar: false, eigene: true } },
	eigeneIntern: { m: (t) => ({ from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: nach(t), toRecipients: [{ emailAddress: { address: 'chef@firma.de' } }] }), erwartet: { antwort: false, unzustellbar: false, eigene: false } },
	exchangeIntern: { m: (t) => ({ from: { emailAddress: { address: '/O=EXCHANGELABS/OU=X/CN=KOLLEGE' } }, receivedDateTime: nach(t), ccRecipients: [{ emailAddress: { address: 'max@example.com' } }] }), erwartet: { antwort: false, unzustellbar: false, eigene: true } },
	entwurf: { m: (t) => ({ from: { emailAddress: { address: 'max@example.com' } }, receivedDateTime: nach(t), isDraft: true }), erwartet: { antwort: false, unzustellbar: false, eigene: false } },
	vorher: { m: () => ({ from: { emailAddress: { address: 'max@example.com' } }, receivedDateTime: nach(-60) }), erwartet: { antwort: false, unzustellbar: false, eigene: false } },
};
const NAMEN = Object.keys(ARTEN);

for (const n of NAMEN) {
	test(`Verlauf: nur "${n}" → ${JSON.stringify(ARTEN[n].erwartet)}`, () => {
		const r = verlaufAuswerten({ messages: [ARTEN[n].m(60)], postfach: POSTFACH, seit: SEIT });
		assert.equal(r.antwort, ARTEN[n].erwartet.antwort);
		assert.equal(r.unzustellbar, ARTEN[n].erwartet.unzustellbar);
		assert.equal(r.letzteEigene !== null, ARTEN[n].erwartet.eigene);
	});
}

// ---------------------------------------------------------------- verlaufAuswerten: alle Paare
for (const a of NAMEN) {
	for (const b of NAMEN) {
		test(`Verlauf: "${a}" (nach 60 min) + "${b}" (nach 120 min) → Ergebnisse addieren sich`, () => {
			const r = verlaufAuswerten({ messages: [ARTEN[a].m(60), ARTEN[b].m(120)], postfach: POSTFACH, seit: SEIT });
			const ea = ARTEN[a].erwartet;
			const eb = ARTEN[b].erwartet;
			assert.equal(r.antwort, ea.antwort || eb.antwort);
			assert.equal(r.unzustellbar, ea.unzustellbar || eb.unzustellbar);
			const erwarteteZeit = eb.eigene ? nach(120) : ea.eigene ? nach(60) : null;
			assert.equal(r.letzteEigene, erwarteteZeit);
		});
	}
}

// ---------------------------------------------------------------- Reihenfolge egal, späteste eigene Mail zählt
const DREIER = [
	['antwort', 'ndr', 'eigeneNachAussen'], ['auto', 'eigeneNachAussen', 'exchangeIntern'], ['ndr', 'auto', 'entwurf'], ['vorher', 'antwort', 'eigeneIntern'],
	['eigeneNachAussen', 'eigeneNachAussen', 'eigeneNachAussen'], ['entwurf', 'entwurf', 'vorher'], ['exchangeIntern', 'ndr', 'antwort'], ['auto', 'auto', 'auto'],
	['eigeneIntern', 'exchangeIntern', 'ndr'], ['antwort', 'antwort', 'vorher'],
];
for (const d of DREIER) {
	test(`Verlauf: Reihenfolge egal für ${d.join(' + ')}`, () => {
		const mails = d.map((n, i) => ARTEN[n].m(60 * (i + 1)));
		const vor = verlaufAuswerten({ messages: mails, postfach: POSTFACH, seit: SEIT });
		const rueck = verlaufAuswerten({ messages: [...mails].reverse(), postfach: POSTFACH, seit: SEIT });
		assert.deepEqual(vor, rueck);
	});
	test(`Verlauf: späteste eigene Mail für ${d.join(' + ')}`, () => {
		const mails = d.map((n, i) => ARTEN[n].m(60 * (i + 1)));
		const r = verlaufAuswerten({ messages: mails, postfach: POSTFACH, seit: SEIT });
		const idx = d.map((n, i) => (ARTEN[n].erwartet.eigene ? i : -1)).filter((i) => i >= 0);
		assert.equal(r.letzteEigene, idx.length ? nach(60 * (Math.max(...idx) + 1)) : null);
	});
}

// ---------------------------------------------------------------- 2-Minuten-Abstand für eigene Mails
for (const [min, zaehlt] of [[0, false], [1, false], [2, false], [2.5, true], [3, true], [10, true], [60 * 24, true]]) {
	test(`Verlauf: eigene Mail ${min} min nach dem Angebot → ${zaehlt ? 'zählt als selbst nachgefasst' : 'zählt nicht (ist das Angebot selbst)'}`, () => {
		const r = verlaufAuswerten({ messages: [ARTEN.eigeneNachAussen.m(min)], postfach: POSTFACH, seit: SEIT });
		assert.equal(r.letzteEigene !== null, zaehlt);
	});
}

// ---------------------------------------------------------------- Randfälle
test('Verlauf: ungültiges "seit" → nichts erkannt', () => {
	assert.deepEqual(verlaufAuswerten({ messages: [ARTEN.antwort.m(60)], postfach: POSTFACH, seit: 'kaputt' }), { antwort: false, unzustellbar: false, letzteEigene: null });
});
test('Verlauf: keine Mails → nichts erkannt', () => {
	assert.deepEqual(verlaufAuswerten({ messages: [], postfach: POSTFACH, seit: SEIT }), { antwort: false, unzustellbar: false, letzteEigene: null });
});
test('Verlauf: messages undefined → nichts erkannt', () => {
	assert.deepEqual(verlaufAuswerten({ postfach: POSTFACH, seit: SEIT }), { antwort: false, unzustellbar: false, letzteEigene: null });
});
test('Verlauf: null-Einträge werden übersprungen', () => {
	assert.equal(verlaufAuswerten({ messages: [null, undefined, ARTEN.antwort.m(60)], postfach: POSTFACH, seit: SEIT }).antwort, true);
});
test('Verlauf: Mail ohne Datum wird übersprungen', () => {
	assert.equal(verlaufAuswerten({ messages: [{ from: { emailAddress: { address: 'max@example.com' } } }], postfach: POSTFACH, seit: SEIT }).antwort, false);
});
test('Verlauf: Mail genau zum Angebotszeitpunkt zählt nicht', () => {
	assert.equal(verlaufAuswerten({ messages: [ARTEN.antwort.m(0)], postfach: POSTFACH, seit: SEIT }).antwort, false);
});
test('Verlauf: Postfach-Domain in Großschrift → Kollegen trotzdem intern', () => {
	const r = verlaufAuswerten({ messages: [ARTEN.eigeneNachAussen.m(60)], postfach: 'Angebote@FIRMA.DE', seit: SEIT });
	assert.equal(r.antwort, false);
	assert.notEqual(r.letzteEigene, null);
});
test('Verlauf: Absender mit Großbuchstaben aus fremder Domain → Antwort', () => {
	assert.equal(verlaufAuswerten({ messages: [{ from: { emailAddress: { address: 'Max@Example.COM' } }, receivedDateTime: nach(60) }], postfach: POSTFACH, seit: SEIT }).antwort, true);
});
test('Verlauf: Subdomain des Kunden ist extern (andere Domain)', () => {
	assert.equal(verlaufAuswerten({ messages: [{ from: { emailAddress: { address: 'x@mail.firma.de' } }, receivedDateTime: nach(60) }], postfach: POSTFACH, seit: SEIT }).antwort, true);
});
test('Verlauf: eigene Mail nur mit Cc nach außen zählt auch', () => {
	const m = { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: nach(60), toRecipients: [{ emailAddress: { address: 'chef@firma.de' } }], ccRecipients: [{ emailAddress: { address: 'max@example.com' } }] };
	assert.notEqual(verlaufAuswerten({ messages: [m], postfach: POSTFACH, seit: SEIT }).letzteEigene, null);
});
test('Verlauf: receivedDateTime hat Vorrang vor sentDateTime', () => {
	const m = { from: { emailAddress: { address: 'max@example.com' } }, receivedDateTime: nach(-10), sentDateTime: nach(60) };
	assert.equal(verlaufAuswerten({ messages: [m], postfach: POSTFACH, seit: SEIT }).antwort, false);
});
