'use strict';
// IPS Angebotsüberwachung – Erkennung, Teil 2: breite Tabellen für die erweiterte Angebotserkennung (erweitert: true),
// so wie der umgebaute Workflow sie im Node "Angebot prüfen" nutzt. Nur erfundene Texte.
const test = require('node:test');
const assert = require('node:assert/strict');
const { istAngebot } = require('../src/angebote');

const pruef = (betreff, inhalt = '', anhaenge = []) => istAngebot({ betreff, inhalt, anhaenge, erweitert: true });

// ---------------------------------------------------------------- Angebotswort × Betragsschreibweise
const WOERTER = ['Angebot', 'Transportangebot', 'Kostenvoranschlag', 'Angebotsnummer 4711', 'Sonderangebot', 'offer', 'quotation', 'quote', 'Preisangebot', 'Rahmenangebot'];
const BETRAEGE = ['450 €', '450€', '1.200,00 €', '1.200,- €', '1.200,-- €', '1.200,– €', '€ 450', '€450', 'EUR 450', '450 EUR', 'Euro 450', '450 Euro'];
for (const w of WOERTER) {
	for (const b of BETRAEGE) {
		test(`Erkennung: "${w}" im Betreff + Betrag "${b}" → Angebot`, () => {
			const r = pruef(`${w} Transport Köln`, `Gesamt: ${b}`);
			assert.equal(r.angebot, true, JSON.stringify(r));
			assert.ok(r.gruende.includes('Wort Angebot'));
			assert.ok(r.gruende.includes('Betrag in Euro'));
		});
	}
}

// ---------------------------------------------------------------- Belege sind nie Angebote
const BELEGE = ['Rechnung', 'Invoice', 'Gutschrift', 'Credit Note', 'Mahnung', 'Zahlungserinnerung', 'Payment Reminder', 'Lieferschein', 'Delivery Note', 'Auftragsbestätigung', 'Order Confirmation'];
for (const b of BELEGE) {
	test(`Beleg: "${b}" im Betreff (auch mit Angebotswort und Betrag) → kein Angebot`, () => {
		const r = pruef(`${b} zu unserem Angebot`, 'Betrag: 450 € netto');
		assert.equal(r.angebot, false);
		assert.ok(r.gruende.includes('Rechnung/Bestätigung'));
	});
	test(`Beleg: "${b}" als Anhangname → kein Angebot`, () => {
		const r = pruef('Angebot Transport', 'Gesamt 450 €', [{ name: `${b} 2026-17.pdf` }]);
		assert.equal(r.angebot, false);
	});
	test(`Beleg: "${b}" nur im Text, ohne Angebotswort → kein Angebot`, () => {
		const r = pruef('Ihre Unterlagen', `Anbei die ${b} über 450 € netto.`);
		assert.equal(r.angebot, false);
	});
	test(`Beleg: "${b}" im Text, aber Angebotswort vorhanden → Angebot bleibt`, () => {
		const r = pruef('Ihr Transport', `Unser Angebot: 450 € netto. Die ${b} folgt nach der Lieferung.`);
		assert.equal(r.angebot, true);
	});
}

// ---------------------------------------------------------------- Euro-Palette ist kein Betrag
const PALETTEN = ['12 Euro-Paletten', '12 EUR-Paletten', '3 Euro Paletten', '5 EUR Paletten', 'Euro-Palette', 'EUR-Pal.', '20 Europaletten', '8 eur-pal'];
for (const p of PALETTEN) {
	test(`Palette: "${p}" mit Angebotswort, ohne echten Betrag → kein Angebot`, () => {
		const r = pruef('Angebot Transport', `Ladung: ${p}, Abholung Montag.`);
		assert.equal(r.angebot, false, JSON.stringify(r));
		assert.ok(!r.gruende.includes('Betrag in Euro'));
	});
	test(`Palette: "${p}" plus echter Betrag → Angebot`, () => {
		const r = pruef('Angebot Transport', `Ladung: ${p}. Preis: 890 € netto.`);
		assert.equal(r.angebot, true);
	});
}

// ---------------------------------------------------------------- Rückfragen ohne Betrag und ohne Anhang
const RUECKFRAGEN = [
	'Für ein Angebot benötigen wir noch die Maße.',
	'Können Sie uns ein Angebot schicken?',
	'Das Angebot folgt morgen.',
	'Wir prüfen Ihre Anfrage und melden uns mit einem Angebot.',
	'Bitte senden Sie uns die Ladeliste für das Angebot.',
	'Haben Sie unser Angebot erhalten?',
	'Wie viele Paletten sollen ins Angebot?',
	'Wir erstellen gerade den Kostenvoranschlag.',
	'Could you send us a quote?',
	'We will send the offer tomorrow.',
	'Please confirm the details for the quotation.',
	'Angebot in Bearbeitung',
	'Rückfrage zum Angebot: Abholadresse?',
	'Ist das Angebot noch gültig?',
	'Wann dürfen wir mit dem Angebot rechnen?',
];
for (const t of RUECKFRAGEN) {
	test(`Rückfrage ohne Betrag: "${t}" → kein Angebot`, () => {
		assert.equal(pruef('Ihre Anfrage', t).angebot, false);
	});
}

// ---------------------------------------------------------------- Betrag + Preiswort ohne Angebotswort
const PREISWOERTER = ['netto', 'brutto', 'zzgl. MwSt', 'zuzüglich Maut', 'inkl. Versicherung', 'inklusive Verladung', 'MwSt', 'USt.', 'pauschal', 'Pauschalpreis', 'Preis', 'Kosten', 'price', 'net', 'plus VAT'];
for (const p of PREISWOERTER) {
	test(`Preis: "${p}" mit "450 €" ohne Angebotswort → Angebot`, () => {
		const r = pruef('Ihr Transport', `Für die Fahrt: 450 € ${p}`);
		assert.equal(r.angebot, true);
		assert.ok(r.gruende.includes('Preisangabe'));
	});
	test(`Preis: "${p}" mit "EUR 1.250,00" ohne Angebotswort → Angebot`, () => {
		assert.equal(pruef('Ihre Anfrage', `${p}: EUR 1.250,00`).angebot, true);
	});
}

// ---------------------------------------------------------------- Angebots-Anhang allein reicht
const ANHAENGE = ['Angebot_123.pdf', 'angebot.pdf', 'Kostenvoranschlag.docx', 'Offer_2026.pdf', 'Quotation-77.pdf', 'quote.pdf', 'IPS-Angebot-K12.pdf', 'ANGEBOT 5.PDF', 'Transportangebot.xlsx', 'Preisangebot Mai.pdf'];
for (const a of ANHAENGE) {
	test(`Anhang: "${a}" bei neutralem Text → Angebot`, () => {
		const r = pruef('Unterlagen', 'Anbei wie besprochen.', [{ name: a }]);
		assert.equal(r.angebot, true);
		assert.ok(r.gruende.includes('Angebots-Anhang'));
	});
}
for (const a of ['Angebot_und_Rechnung.pdf', 'Angebot-Lieferschein.pdf', 'Offer invoice.pdf', 'Angebot Gutschrift.pdf', 'Quote order confirmation.pdf']) {
	test(`Anhang: "${a}" enthält ein Belegwort → kein Angebot`, () => {
		assert.equal(pruef('Unterlagen', 'Anbei.', [{ name: a }]).angebot, false);
	});
}

// ---------------------------------------------------------------- normale Mails
const NORMAL = [
	['Termin Montag', 'Passt Ihnen 10 Uhr?'],
	['Danke', 'Vielen Dank für das Gespräch.'],
	['Lieferung', 'Die Ware ist angekommen.'],
	['Urlaub', 'Ich bin ab Montag wieder da.'],
	['Frage', 'Wo finde ich die Ladeliste?'],
	['Kontakt', 'Meine neue Telefonnummer lautet 0221 123456.'],
	['Abholung', 'Abholung um 14 Uhr an Rampe 3.'],
	['Status', 'Der LKW steht im Stau.'],
	['Info', 'Wir haben 3 Paletten geladen.'],
	['Glückwunsch', 'Alles Gute zum Firmenjubiläum!'],
	['Re: Rückruf', 'Bitte rufen Sie mich zurück.'],
	['Protokoll', 'Anbei das Protokoll der Besprechung.'],
	['Adresse', 'Neue Lieferadresse: Hauptstraße 5.'],
	['Bestätigung Termin', 'Wir bestätigen den Termin am 12.01.'],
	['Wetter', 'Wegen Glätte verzögert sich die Tour.'],
	['Zollpapiere', 'Die Zollpapiere liegen bei.'],
	['Schulung', 'Die Schulung findet am Freitag statt.'],
	['Feedback', 'Der Fahrer war sehr freundlich.'],
	['Öffnungszeiten', 'Wir haben zwischen den Jahren geschlossen.'],
	['Kennzeichen', 'Kennzeichen K-AB 1234, Ankunft 8 Uhr.'],
];
for (const [b, t] of NORMAL) {
	test(`Normale Mail: "${b}" → kein Angebot`, () => {
		assert.equal(pruef(b, t).angebot, false);
	});
}

// ---------------------------------------------------------------- HTML-Inhalt (uniqueBody als HTML)
const HTML = [
	'<p>Unser Angebot</p><p>450&nbsp;€</p>',
	'<div>Angebot:<br>EUR&nbsp;1.200,00</div>',
	'<table><tr><td>Angebot</td><td>990 €</td></tr></table>',
	'<b>Angebot</b> <i>netto 300 €</i>',
	'<p>Preis</p><p>1.500,- €</p>',
	'<span>Kostenvoranschlag</span><span>€ 75</span>',
	'<p>offer</p><p>EUR 210</p>',
	'<div><p>Gesamtpreis netto</p><p>2.000 EUR</p></div>',
	'<p>Angebot</p>\n\n<p>620 Euro</p>',
	'<ul><li>Pauschal</li><li>480 €</li></ul>',
];
for (const h of HTML) {
	test(`HTML: ${h.slice(0, 40)} → Angebot`, () => {
		assert.equal(pruef('Ihre Anfrage', h).angebot, true);
	});
}

// ---------------------------------------------------------------- Gründe sind nachvollziehbar
test('Gründe: nur Angebotswort → ein Grund, kein Angebot', () => {
	assert.deepEqual(pruef('Angebot', 'folgt').gruende, ['Wort Angebot']);
});
test('Gründe: Wort + Betrag + Preis', () => {
	assert.deepEqual(pruef('Angebot', '450 € netto').gruende, ['Wort Angebot', 'Betrag in Euro', 'Preisangabe']);
});
test('Gründe: nur Anhang', () => {
	assert.deepEqual(pruef('Unterlagen', 'anbei', [{ name: 'Angebot.pdf' }]).gruende, ['Angebots-Anhang']);
});
test('Gründe: Beleg wird genannt', () => {
	assert.ok(pruef('Rechnung 12', '450 €').gruende.includes('Rechnung/Bestätigung'));
});
test('Gründe: leere Mail → keine Gründe', () => {
	assert.deepEqual(pruef('', ''), { angebot: false, gruende: [] });
});
test('Gründe: undefined überall → kein Fehler', () => {
	assert.deepEqual(istAngebot({ erweitert: true }), { angebot: false, gruende: [] });
});
test('Gründe: Anhänge als reine Namen (Strings) werden gelesen', () => {
	assert.equal(pruef('Unterlagen', 'anbei', ['Angebot.pdf']).angebot, true);
});
test('Gründe: Anhang null in der Liste stört nicht', () => {
	assert.equal(pruef('Unterlagen', 'anbei', [null, { name: 'Angebot.pdf' }]).angebot, true);
});
test('Gründe: Ergebnis ist immer boolean', () => {
	for (const [b, t] of [['Angebot', '450 €'], ['x', 'y'], ['Rechnung', '1 €']]) assert.equal(typeof pruef(b, t).angebot, 'boolean');
});
test('Gründe: Groß-/Kleinschreibung egal', () => {
	assert.equal(pruef('ANGEBOT', '450 EUR NETTO').angebot, true);
	assert.equal(pruef('angebot', '450 eur netto').angebot, true);
});
