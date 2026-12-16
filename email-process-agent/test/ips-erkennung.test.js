'use strict';
// IPS Angebotsüberwachung: Erkennt der Workflow, ob eine gesendete Mail ein Angebot ist? (src/angebote.js istAngebot)
// Der Workflow nutzt die erweiterte Erkennung (erweitert: true); der große Agent behält die bisherigen Regeln.
const test = require('node:test');
const assert = require('node:assert/strict');
const { istAngebot } = require('../src/angebote');

const ist = (betreff, inhalt, anhaenge) => istAngebot({ betreff, inhalt, anhaenge, erweitert: true }).angebot;
const istAlt = (betreff, inhalt, anhaenge) => istAngebot({ betreff, inhalt, anhaenge }).angebot;

// ---------------------------------------------------------------- Wort "Angebot" + Betrag in Euro
const WOERTER = ['Angebot', 'Angebote', 'Angebotsnummer', 'Kostenvoranschlag', 'offer', 'quotation', 'quote'];
const BETRAEGE = ['450 €', '450€', '450,00 €', '1.250,50 €', '€ 450', '€450', 'EUR 450', '450 EUR', '450 Euro', 'EURO 99'];
for (const w of WOERTER) {
	for (const b of BETRAEGE) {
		test(`Angebot erkannt: Wort "${w}" mit Betrag "${b}"`, () => {
			assert.equal(ist('AW: Ihre Anfrage', `Guten Tag, hier unser ${w}: ${b}. Viele Grüße`), true);
		});
	}
}

// ---------------------------------------------------------------- Betrag in Euro + Preiswort (ohne Wort "Angebot")
const PREISWOERTER = ['netto', 'brutto', 'zzgl. MwSt.', 'zuzüglich', 'inkl.', 'inklusive', 'MwSt', 'USt.', 'pauschal', 'Pauschalpreis', 'Preis', 'Kosten', 'price', 'net', 'plus VAT'];
for (const p of PREISWOERTER) {
	for (const b of ['450,00 €', 'EUR 1.200']) {
		test(`Angebot erkannt: Betrag "${b}" mit Preiswort "${p}"`, () => {
			assert.equal(ist('AW: Ihre Anfrage', `Summe ${b} ${p}`), true);
		});
	}
}

// ---------------------------------------------------------------- Angebots-Anhang reicht allein
const ANHAENGE = ['Angebot_4711.pdf', 'angebot.pdf', 'Kostenvoranschlag-2026.pdf', 'Offer_123.pdf', 'Quotation.pdf', 'quote-final.docx', 'ANGEBOT.PDF', 'Mein Angebot v2.xlsx'];
for (const name of ANHAENGE) {
	test(`Angebot erkannt: Anhang "${name}" ohne Betrag im Text`, () => {
		assert.equal(ist('Unterlagen', 'Anbei die gewünschten Unterlagen.', [{ name }]), true);
	});
}

test('Anhang als reiner Text (ohne Objekt) wird auch gelesen', () => {
	assert.equal(ist('Unterlagen', 'Anbei.', ['Angebot_1.pdf']), true);
});

test('Anhänge ohne Angebotsbezug machen aus der Mail kein Angebot', () => {
	assert.equal(ist('Unterlagen', 'Anbei die Unterlagen.', [{ name: 'Lieferschein.pdf' }, { name: 'Foto.jpg' }, { name: 'AGB.pdf' }]), false);
});

test('Leere oder kaputte Anhangliste stört nicht', () => {
	assert.equal(ist('Unterlagen', 'Anbei.', [null, {}, { name: '' }]), false);
	assert.equal(ist('Angebot', '450 €', null), true);
});

// ---------------------------------------------------------------- keine Angebote
const KEINE = [
	['Rückruf', 'Wir melden uns morgen telefonisch.'],
	['Rückfrage', 'Für ein Angebot benötigen wir noch das Gewicht.'],
	['Danke', 'Vielen Dank für Ihre Anfrage, wir prüfen das.'],
	['Kosten', 'Die Kosten besprechen wir am Telefon.'],
	['Preis', 'Preis folgt.'],
	['Menge', 'Bitte senden Sie uns 3 Paletten.'],
	['Telefon', 'Rufnummer 0221 123456'],
	['Termin', 'Termin am 14.12.2026 um 10:00 Uhr.'],
	['Lager', 'Wir haben 450 Stück auf Lager.'],
	['Später', 'Gerne erstellen wir Ihnen ein Angebot, sobald die Maße vorliegen.'],
	['Offer', 'Our offer will follow next week.'],
	['Quote', 'Please quote the reference number in your reply.'],
	['Info', 'Betrag: 450 €'],
	['Eurozone', 'Wir liefern in die ganze Euro-Zone.'],
	['Signatur', 'Mit freundlichen Grüßen\nMax Muster\nTel. 0221 99887766'],
	['Abwesend', 'Ich bin bis zum 05.01. nicht im Büro.'],
];
for (const [betreff, inhalt] of KEINE) {
	test(`Kein Angebot: "${inhalt.slice(0, 50)}"`, () => {
		assert.equal(ist(betreff, inhalt), false);
	});
}

test('Leere Eingaben sind kein Angebot', () => {
	assert.equal(istAngebot({ erweitert: true }).angebot, false);
	assert.equal(ist(null, null, null), false);
	assert.equal(ist('', '', []), false);
});

// ---------------------------------------------------------------- Betreff, HTML, Groß/Klein
test('Betreff allein kann das Angebot tragen', () => {
	assert.equal(ist('Angebot 450 €', ''), true);
});

test('Wort im Betreff und Betrag im Text werden zusammen gewertet', () => {
	assert.equal(ist('Ihr Angebot', 'Der Betrag liegt bei 980 €.'), true);
});

test('Groß- und Kleinschreibung ist egal', () => {
	assert.equal(ist('', 'ANGEBOT: 450 EUR'), true);
	assert.equal(ist('', 'angebot: 450 eur'), true);
});

test('HTML-Mail: Tags werden entfernt, Angebot wird erkannt', () => {
	assert.equal(ist('', '<p>Unser <b>Angebot</b>:</p><p>450,00&nbsp;€</p>'), true);
});

test('HTML-Mail: &nbsp; zwischen Zahl und Euro wird als Leerzeichen gelesen', () => {
	assert.equal(ist('', 'Summe 450&nbsp;€ netto'), true);
});

test('HTML-Mail: Text in Tag-Attributen zählt nicht', () => {
	assert.equal(ist('', '<span title="Angebot 450 € netto">Hallo, wir melden uns.</span>'), false);
});

test('Zeilenumbrüche zwischen Wort und Betrag stören nicht', () => {
	assert.equal(ist('', 'Angebot\n\n\nGesamt: 450 €'), true);
});

// ---------------------------------------------------------------- Gründe (nachvollziehbar)
test('Gründe: alle vier Merkmale werden genannt', () => {
	const r = istAngebot({ betreff: 'Angebot', inhalt: '450 € netto', anhaenge: [{ name: 'Angebot.pdf' }], erweitert: true });
	assert.deepEqual(r.gruende, ['Wort Angebot', 'Betrag in Euro', 'Preisangabe', 'Angebots-Anhang']);
});

test('Gründe: nur das Wort, kein Angebot', () => {
	const r = istAngebot({ betreff: '', inhalt: 'Ein Angebot folgt.', erweitert: true });
	assert.deepEqual(r.gruende, ['Wort Angebot']);
	assert.equal(r.angebot, false);
});

test('Gründe: leer bei einer normalen Mail', () => {
	assert.deepEqual(istAngebot({ betreff: 'Hallo', inhalt: 'Bis morgen.', erweitert: true }).gruende, []);
});

test('Gründe: nur Betrag, kein Angebot', () => {
	const r = istAngebot({ betreff: '', inhalt: 'Betrag: 450 €', erweitert: true });
	assert.deepEqual(r.gruende, ['Betrag in Euro']);
	assert.equal(r.angebot, false);
});

// ---------------------------------------------------------------- behobene Lücken (früher todo)
test('Lücke 1: "Euro-Paletten" mit Zahl ist kein Betrag (Rückfrage zum Angebot)', () => {
	assert.equal(ist('AW: Anfrage', 'Für ein Angebot benötigen wir noch die Maße der 4 Euro-Paletten.'), false);
});

test('Lücke 2: "Euro-Paletten" mit Kostenhinweis ist kein Angebot', () => {
	assert.equal(ist('Abholung', 'Die Kosten für 2 Euro-Paletten übernimmt der Absender.'), false);
});

test('Lücke 3: Rechnung mit Betrag und "netto" ist kein Angebot', () => {
	assert.equal(ist('Rechnung 4711', 'Rechnung Nr. 4711: 450,00 € netto, zahlbar in 14 Tagen.'), false);
});

test('Lücke 4: Auftragsbestätigung mit Betrag ist kein Angebot', () => {
	assert.equal(ist('Auftragsbestätigung', 'Wir bestätigen Ihren Auftrag über 450,00 € netto.'), false);
});

test('Lücke 5: zusammengesetztes Wort "Transportangebot" mit Betrag ist ein Angebot', () => {
	assert.equal(ist('Ihre Anfrage', 'Transportangebot: 450 € für die Strecke Köln – Bonn'), true);
});

test('Lücke 6: Betrag im Format "1.200,- €" wird erkannt', () => {
	assert.equal(ist('Ihre Anfrage', 'Angebot: 1.200,- € netto'), true);
});

// ---------------------------------------------------------------- Paletten: Varianten
const PALETTEN = ['4 Euro-Paletten', '4 Europaletten', '4 Euro Paletten', '4 EUR-Paletten', '4 Eur-Palette', '10 Euro-Pal.', '2 Euro - Paletten'];
for (const p of PALETTEN) {
	test(`Paletten: "${p}" mit Preiswort ist kein Betrag`, () => {
		assert.equal(ist('Abholung', `Abholung von ${p}, Kosten trägt der Empfänger.`), false);
	});
	test(`Paletten: "${p}" neben echtem Betrag stört das Angebot nicht`, () => {
		assert.equal(ist('Ihr Angebot', `Transport von ${p}: 380,00 € netto.`), true);
	});
}

// ---------------------------------------------------------------- Beträge mit Strich
for (const b of ['1.200,- €', '1.200,-€', '450,-- €', '99,– €', '1.200.- EUR', '1200,- Euro']) {
	test(`Betrag mit Strich: "${b}" zählt als Betrag`, () => {
		assert.equal(ist('', `Summe ${b} netto`), true);
	});
}

// ---------------------------------------------------------------- zusammengesetzte Angebotswörter
for (const w of ['Transportangebot', 'Sonderangebot', 'Preisangebot', 'Festpreisangebot', 'Gesamtangebot', 'Nachtragsangebot', 'Kostenvoranschlagsnummer']) {
	test(`Komposita: "${w}" mit Betrag ist ein Angebot`, () => {
		assert.equal(ist('', `Unser ${w}: 450 €`), true);
	});
	test(`Komposita: "${w}" ohne Betrag und Anhang ist kein Angebot`, () => {
		assert.equal(ist('', `Zum ${w} melden wir uns noch.`), false);
	});
}

// ---------------------------------------------------------------- Belege sind keine Angebote
const BELEGE = [
	['Rechnung 4711', 'Anbei 450,00 € netto.'],
	['Ihre Rechnung Nr. 12', 'Betrag: 1.200 € brutto.'],
	['Invoice 2026-12', 'Total 300 EUR net.'],
	['Gutschrift', 'Wir schreiben Ihnen 50,00 € netto gut.'],
	['Mahnung', 'Offener Betrag 450 € zzgl. Mahngebühr.'],
	['Zahlungserinnerung', 'Bitte überweisen Sie 450 € brutto.'],
	['Lieferschein 88', 'Ware im Wert von 450 € netto.'],
	['Auftragsbestätigung 4711', 'Preis 450 € netto.'],
	['Order confirmation', 'Price 300 EUR net.'],
	['AB zu Ihrer Bestellung', 'Auftragsbestätigung: 450 € netto.'],
];
for (const [betreff, inhalt] of BELEGE) {
	test(`Beleg: "${betreff}" ist kein Angebot`, () => {
		assert.equal(ist(betreff, inhalt), false);
	});
}

test('Beleg: Rechnungs-Anhang mit Betrag ist kein Angebot', () => {
	assert.equal(ist('Unterlagen', 'Summe 450 € netto.', [{ name: 'Rechnung_4711.pdf' }]), false);
});

test('Beleg: Auftragsbestätigung zu einem Angebot ist trotzdem kein neues Angebot', () => {
	assert.equal(ist('Auftragsbestätigung zu Angebot 4711', 'Vielen Dank, wir bestätigen 450 € netto.'), false);
});

test('Beleg: Angebot mit Hinweis "Rechnung nach Lieferung" bleibt ein Angebot', () => {
	assert.equal(ist('Ihr Angebot', 'Unser Angebot: 450 € netto. Die Rechnung erhalten Sie nach Lieferung.'), true);
});

test('Beleg: Angebots-Anhang mit Zahlungshinweis im Text bleibt ein Angebot', () => {
	assert.equal(ist('Unterlagen', 'Zahlbar nach Rechnungsstellung.', [{ name: 'Angebot_7.pdf' }]), true);
});

test('Beleg: Grund "Rechnung/Bestätigung" wird genannt', () => {
	assert.ok(istAngebot({ betreff: 'Rechnung 1', inhalt: '450 € netto', erweitert: true }).gruende.includes('Rechnung/Bestätigung'));
});

// ---------------------------------------------------------------- der große Agent bleibt unverändert
const ALT = [
	['Euro-Paletten (Agent erkennt weiter als Betrag)', 'AW: Anfrage', 'Für ein Angebot benötigen wir noch die Maße der 4 Euro-Paletten.', true],
	['Rechnung (Agent wie bisher)', 'Rechnung 4711', 'Rechnung Nr. 4711: 450,00 € netto.', true],
	['Transportangebot (Agent wie bisher)', 'Ihre Anfrage', 'Transportangebot: 450 € für die Strecke', false],
	['1.200,- € (Agent wie bisher)', 'Ihre Anfrage', 'Angebot: 1.200,- € netto', false],
	['normales Angebot', 'Angebot', 'Unser Angebot: 450 € netto', true],
	['keine Angebots-Mail', 'Termin', 'Bis morgen.', false],
];
for (const [name, betreff, inhalt, erwartet] of ALT) {
	test(`Großer Agent unverändert: ${name}`, () => {
		assert.equal(istAlt(betreff, inhalt), erwartet);
	});
}
