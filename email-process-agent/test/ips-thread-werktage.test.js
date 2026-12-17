'use strict';
// IPS Angebotsüberwachung: Thread-/Betreff-Erkennung (src/ipsVerlauf.js) und Werktage mit Feiertagen
// (src/ipsAngebot.js + src/fristen.js), dazu die betroffenen Code-Nodes. Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const v = require('../src/ipsVerlauf');
const ia = require('../src/ipsAngebot');
const fristen = require('../src/fristen');
const angebote = require('../src/angebote');
const h = require('./helpers/ips');

const wf = h.workflow();
const ZEIT = { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage };
const BASIS = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' } };
const W = (extra = {}) => ({ ...BASIS, frist_art: 'werktage', ...extra });
// Ortszeit Berlin als "YYYY-MM-DD HH:mm"
const lokal = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

// ================================================================ Betreff-Kern
const KERNE = [
	['AW: Angebot 4711', 'angebot 4711'],
	['RE: Angebot 4711', 'angebot 4711'],
	['Re: Angebot 4711', 'angebot 4711'],
	['WG: Angebot 4711', 'angebot 4711'],
	['FW: Angebot 4711', 'angebot 4711'],
	['Fwd: Angebot 4711', 'angebot 4711'],
	['SV: Angebot 4711', 'angebot 4711'],
	['VS: Angebot 4711', 'angebot 4711'],
	['Antw: Angebot 4711', 'angebot 4711'],
	['Antwort: Angebot 4711', 'angebot 4711'],
	['TR: Angebot 4711', 'angebot 4711'],
	['RIF: Angebot 4711', 'angebot 4711'],
	['RES: Angebot 4711', 'angebot 4711'],
	['ENC: Angebot 4711', 'angebot 4711'],
	['Odp: Angebot 4711', 'angebot 4711'],
	['AW: AW: WG: Angebot 4711', 'angebot 4711'],
	['RE[2]: Angebot 4711', 'angebot 4711'],
	['RE(3): Angebot 4711', 'angebot 4711'],
	['AW : Angebot 4711', 'angebot 4711'],
	['[EXT] Angebot 4711', 'angebot 4711'],
	['[Extern] AW: Angebot 4711', 'angebot 4711'],
	['AW: [EXTERNAL] Angebot 4711', 'angebot 4711'],
	['*EXT* Angebot 4711', 'angebot 4711'],
	['[SPAM?] RE: Angebot 4711', 'angebot 4711'],
	['  AW:   Angebot   4711  ', 'angebot 4711'],
	['AW: Angebot Nr. 4711 – Halle 3', 'angebot nr 4711 halle 3'],
	['Angebot: Halle 3', 'angebot halle 3'],
	['Preisvorschlag', 'preisvorschlag'],
	['AW: Preisvorschlag', 'preisvorschlag'],
	['Ihr Angebot Köln–Bonn', 'ihr angebot köln bonn'],
	['ÄNDERUNG Übergabe', 'änderung übergabe'],
	['', ''],
	[null, ''],
	[undefined, ''],
	['AW:', ''],
	['RE: RE:', ''],
	['Reparatur Angebot', 'reparatur angebot'],
	['Review: Angebot', 'review angebot'],
	['Ware Angebot', 'ware angebot'],
	['Fwdx: Angebot', 'fwdx angebot'],
];
for (const [ein, aus] of KERNE) {
	test(`betreffKern: ${JSON.stringify(ein)} → "${aus}"`, () => assert.equal(v.betreffKern(ein), aus));
}

// ================================================================ Nummern
const NUMMERN = [
	['Angebot 4711', ['4711']],
	['Angebot AN-2026-0815', ['0815']],
	['Angebot 2026', []],
	['Angebot 1999', []],
	['Angebot 2100', ['2100']],
	['Angebot 123', []],
	['Angebot 12345', ['12345']],
	['Angebot 4711 und 4711', ['4711']],
	['Angebot 4711 / 4712', ['4711', '4712']],
	['AW: Ihr Angebot Nr. 100234 vom 12.12.2026', ['100234']],
	['Angebot', []],
	['', []],
	['Projekt 0001', ['0001']],
	['Q-2026-12345', ['12345']],
];
for (const [ein, aus] of NUMMERN) {
	test(`nummern: "${ein}" → ${JSON.stringify(aus)}`, () => assert.deepEqual(v.nummern(ein), aus));
}

// ================================================================ Betreff passt
const PASST = [
	['Angebot 4711', 'AW: Angebot 4711', true],
	['Angebot 4711', 'Rückfrage zu 4711', true],
	['Angebot 4711', 'Bestellung 4711 bestätigt', true],
	['Angebot 4711', 'Angebot 4712', false],
	['Angebot Transport Köln – Bonn', 'AW: Angebot Transport Köln – Bonn', true],
	['Angebot Transport Köln – Bonn', 'Rückfrage: Angebot Transport Köln Bonn', true],
	['Angebot Transport Köln – Bonn', 'AW: Transport Köln – Bonn', true],
	['Angebot Transport Köln – Bonn', 'Transport', false],
	['Angebot', 'AW: Angebot', true],
	['Angebot', 'Angebot Halle', false],
	['Preisvorschlag', 'RE: Preisvorschlag', true],
	['Preisvorschlag', 'Preisvorschlag Lager', false],
	['Preisvorschlag Lagerhalle', 'AW: Unser Preisvorschlag Lagerhalle Ost', true],
	['Angebot 2026', 'Angebot 2026 Halle', false],
	['Preisvorschlag Lagerhalle', 'Preisvorschlag', false],
	['Transport Köln', 'AW: Angebot Transport Köln morgen', true],
	['Unser Angebot', 'Unser Angebot Halle', false],
	['Angebot 2026', 'Rechnung 2026', false],
	['', 'Angebot', false],
	['Angebot', '', false],
	['AW:', 'AW:', false],
	['Angebot AN-2026-0815', 'AW: AN 0815', true],
	['Angebot Nr. 4711', 'Fwd: [EXT] AW: Angebot Nr. 4711', true],
	['Wartungsvertrag Kälteanlage', 'AW: [Extern] Wartungsvertrag Kälteanlage', true],
	['Wartungsvertrag Kälteanlage', 'Wartungsvertrag', false],
	['Angebot Gerüstbau', 'Angebot Gerüstbauarbeiten', false],
];
for (const [a, b, erwartet] of PASST) {
	test(`betreffPasst: "${a}" ~ "${b}" → ${erwartet}`, () => assert.equal(v.betreffPasst(a, b), erwartet));
	test(`betreffPasst ist symmetrisch: "${b}" ~ "${a}"`, () => assert.equal(v.betreffPasst(b, a), erwartet));
}

// ================================================================ Suchbegriff
const SUCHE = [
	['Angebot 4711', '4711'],
	['Angebot AN-2026-0815', '0815'],
	['Angebot 4711 / 100234', '100234'],
	['Preisvorschlag', 'preisvorschlag'],
	['Angebot Transport Köln – Bonn', 'transport'],
	['Ihr Angebot', 'angebot'],
	['Angebot', 'angebot'],
	['AW: Angebot Wartungsvertrag', 'wartungsvertrag'],
	['Angebot 2026', 'angebot'],
	['abc', null],
	['', null],
	['AW:', null],
	['Gerüst "Halle" 3', 'gerüst'],
	["Angebot O'Brien Logistik", 'logistik'],
];
for (const [ein, aus] of SUCHE) {
	test(`suchbegriff: "${ein}" → ${aus}`, () => assert.equal(v.suchbegriff(ein), aus));
}
test('suchbegriff enthält nur Buchstaben und Ziffern (kein Ausbruch aus $search)', () => {
	for (const s of ['A"B" OR subject:x', "x' or 1=1", 'Angebot \\" hallo', 'Angebot (Halle) [3] {x}', 'Angebot <script>']) {
		const b = v.suchbegriff(s);
		assert.ok(b === null || /^[\p{L}\p{N}]+$/u.test(b), `${s} → ${b}`);
	}
});

// ================================================================ Kopfzeilen-Filter
test('kopfzeilenFilter: In-Reply-To (PR_IN_REPLY_TO_ID 0x1042) mit Message-ID', () => {
	assert.equal(v.kopfzeilenFilter('<abc@firma.de>'), "singleValueExtendedProperties/any(ep: ep/id eq 'String 0x1042' and ep/value eq '<abc@firma.de>')");
});
test('kopfzeilenFilter: Hochkomma wird verdoppelt (OData)', () => {
	assert.match(v.kopfzeilenFilter("<a'b@firma.de>"), /ep\/value eq '<a''b@firma\.de>'/);
});
for (const leer of ['', '   ', null, undefined]) {
	test(`kopfzeilenFilter: leer (${JSON.stringify(leer)}) → null`, () => assert.equal(v.kopfzeilenFilter(leer), null));
}
test('kopfzeilenFilter: Leerzeichen außen werden entfernt', () => assert.match(v.kopfzeilenFilter('  <x@y.de> '), /eq '<x@y\.de>'\)$/));

// ================================================================ Treffer zuordnen
const mail = (von, betreff, extra = {}) => ({ id: `${von}|${betreff}|${extra.receivedDateTime || ''}`, from: { emailAddress: { address: von } }, subject: betreff, receivedDateTime: '2026-12-15T08:00:00Z', isDraft: false, ...extra });
const T = (betreffSuche, extra = {}) => v.treffer({ betreff: 'Angebot 4711', empfaenger: ['max@kunde.de', 'einkauf@kunde.de'], postfach: 'angebote@firma.de', kopfzeile: [], betreffSuche, ...extra });

const ZUORDNUNG = [
	['Empfänger selbst, passender Betreff', mail('max@kunde.de', 'AW: Angebot 4711'), true],
	['Kollege beim Kunden (gleiche Domain)', mail('chef@kunde.de', 'Rückfrage 4711'), true],
	['Großschreibung in der Adresse', mail('Chef@Kunde.DE', 'AW: Angebot 4711'), true],
	['fremde Firma mit gleicher Nummer', mail('x@anderefirma.de', 'Angebot 4711'), false],
	['Kunde, aber Betreff passt nicht', mail('max@kunde.de', 'Weihnachtsgrüße'), false],
	['Kunde, andere Nummer', mail('max@kunde.de', 'Angebot 4712'), false],
	['ohne Absender', { subject: 'AW: Angebot 4711', receivedDateTime: '2026-12-15T08:00:00Z' }, false],
	['Absender ohne @', mail('kunde', 'AW: Angebot 4711'), false],
	['eigene Mail an Empfänger (selbst nachgefasst)', mail('kollege@firma.de', 'Angebot 4711', { toRecipients: [{ emailAddress: { address: 'max@kunde.de' } }] }), true],
	['eigene Mail an Empfänger per CC', mail('kollege@firma.de', 'Angebot 4711', { ccRecipients: [{ emailAddress: { address: 'einkauf@kunde.de' } }] }), true],
	['eigene Mail an anderen Kunden', mail('kollege@firma.de', 'Angebot 4711', { toRecipients: [{ emailAddress: { address: 'x@anderefirma.de' } }] }), false],
	['eigene Mail ohne Empfänger', mail('kollege@firma.de', 'Angebot 4711'), false],
	['eigene Mail an Kollegen beim Kunden (nicht Empfänger)', mail('kollege@firma.de', 'Angebot 4711', { toRecipients: [{ emailAddress: { address: 'chef@kunde.de' } }] }), false],
	['kein Objekt', null, false],
	['Text statt Mail', 'AW: Angebot 4711', false],
];
for (const [name, m, erwartet] of ZUORDNUNG) {
	test(`treffer (Betreff-Suche): ${name} → ${erwartet ? 'zählt' : 'zählt nicht'}`, () => {
		assert.equal(T([m]).betreff.length, erwartet ? 1 : 0);
	});
}
for (const fm of ['gmail.com', 'gmx.de', 'web.de', 't-online.de', 'outlook.com', 'hotmail.de', 'yahoo.de', 'icloud.com', 'posteo.de', 'proton.me']) {
	test(`treffer: Freemail-Domain ${fm} – nur die Empfänger-Adresse selbst zählt, nicht die Domain`, () => {
		const r = v.treffer({ betreff: 'Angebot 4711', empfaenger: [`max@${fm}`], postfach: 'angebote@firma.de', kopfzeile: [], betreffSuche: [mail(`max@${fm}`, 'AW: Angebot 4711'), mail(`fremd@${fm}`, 'AW: Angebot 4711')] });
		assert.deepEqual(r.betreff.map((m) => m.from.emailAddress.address), [`max@${fm}`]);
	});
}
test('treffer: eigene Domain als Empfänger-Domain zählt nicht als Kunden-Domain', () => {
	const r = v.treffer({ betreff: 'Angebot 4711', empfaenger: ['max@kunde.de', 'chef@firma.de'], postfach: 'angebote@firma.de', kopfzeile: [], betreffSuche: [mail('kollege@firma.de', 'AW: Angebot 4711')] });
	assert.equal(r.betreff.length, 0);
});
test('treffer: Kopfzeilen-Treffer zählen immer (antworten nachweislich auf das Angebot)', () => {
	const k = [mail('x@irgendwo.de', 'Ganz anderer Betreff'), mail('kollege@firma.de', 'Intern')];
	assert.equal(T([], { kopfzeile: k }).kopfzeile.length, 2);
});
test('treffer: Kopfzeile filtert Nicht-Objekte', () => assert.equal(T([], { kopfzeile: [null, 'x', 3, mail('a@b.de', 'x')] }).kopfzeile.length, 1));
test('treffer: ohne Listen → leer', () => assert.deepEqual(v.treffer({ betreff: 'Angebot 4711', empfaenger: [], postfach: 'a@firma.de' }), { kopfzeile: [], betreff: [] }));
test('treffer: Empfänger ohne @ werden ignoriert', () => {
	const r = v.treffer({ betreff: 'Angebot 4711', empfaenger: ['kunde.de', ''], postfach: 'a@firma.de', betreffSuche: [mail('x@kunde.de', 'AW: Angebot 4711')] });
	assert.equal(r.betreff.length, 0);
});

// ================================================================ Zusammenführen
const auswerten = (messages) => angebote.verlaufAuswerten({ messages, postfach: 'angebote@firma.de', seit: '2026-12-14T09:00:00Z' });
test('zusammenfuehren: doppelte Mails (gleiche id) nur einmal', () => {
	const m = mail('max@kunde.de', 'AW: Angebot 4711');
	const r = v.zusammenfuehren({ quellen: { verlauf: [m], kopfzeile: [m], empfaenger: [m], betreff: [m] }, auswerten });
	assert.equal(r.messages.length, 1);
	assert.equal(r.antwort_ueber, 'verlauf');
});
test('zusammenfuehren: ohne id über Zeit, Absender und Betreff entdoppelt', () => {
	const a = { from: { emailAddress: { address: 'a@kunde.de' } }, subject: 'x', receivedDateTime: '2026-12-15T08:00:00Z' };
	assert.equal(v.zusammenfuehren({ quellen: { verlauf: [a], betreff: [{ ...a }] } }).messages.length, 1);
});
const UEBER = [
	['nur Kopfzeile', { kopfzeile: [mail('max@kunde.de', 'Neuer Betreff')] }, 'kopfzeile'],
	['nur Betreff', { betreff: [mail('chef@kunde.de', 'Rückfrage 4711')] }, 'betreff'],
	['nur Empfänger', { empfaenger: [mail('max@kunde.de', 'Hallo')] }, 'empfaenger'],
	['Verlauf gewinnt', { verlauf: [mail('max@kunde.de', 'AW: Angebot 4711', { id: 'v1' })], kopfzeile: [mail('max@kunde.de', 'x', { id: 'k1' })] }, 'verlauf'],
	['Kopfzeile vor Empfänger', { kopfzeile: [mail('max@kunde.de', 'x', { id: 'k1' })], empfaenger: [mail('max@kunde.de', 'y', { id: 'e1' })] }, 'kopfzeile'],
	['nur Abwesenheitsnotiz', { kopfzeile: [mail('max@kunde.de', 'Automatische Antwort: Angebot 4711')] }, ''],
	['nur eigene Mails', { verlauf: [mail('kollege@firma.de', 'Angebot 4711')] }, ''],
	['Antwort vor dem Angebot', { betreff: [mail('max@kunde.de', 'Angebot 4711', { receivedDateTime: '2026-12-13T08:00:00Z' })] }, ''],
	['nichts', {}, ''],
];
for (const [name, quellen, erwartet] of UEBER) {
	test(`zusammenfuehren: antwort_ueber bei "${name}" → "${erwartet}"`, () => assert.equal(v.zusammenfuehren({ quellen, auswerten }).antwort_ueber, erwartet));
}
test('zusammenfuehren: ohne auswerten → antwort_ueber leer', () => assert.equal(v.zusammenfuehren({ quellen: { verlauf: [mail('a@b.de', 'x')] } }).antwort_ueber, ''));
test('zusammenfuehren: Reihenfolge verlauf, kopfzeile, empfaenger, betreff', () => {
	const r = v.zusammenfuehren({ quellen: { betreff: [mail('d@k.de', 'x', { id: 'd' })], empfaenger: [mail('c@k.de', 'x', { id: 'c' })], kopfzeile: [mail('b@k.de', 'x', { id: 'b' })], verlauf: [mail('a@k.de', 'x', { id: 'a' })] } });
	assert.deepEqual(r.messages.map((m) => m.id), ['a', 'b', 'c', 'd']);
});
test('zusammenfuehren: unbekannte Quellen werden ignoriert, Nicht-Objekte übersprungen', () => {
	const r = v.zusammenfuehren({ quellen: { fremd: [mail('a@b.de', 'x')], verlauf: [null, 'x'] } });
	assert.equal(r.messages.length, 0);
});

// ================================================================ Feiertage (über fristen.feiertage) und Werktage
const BUNDESWEIT_2027 = ['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-17', '2027-10-03', '2027-12-25', '2027-12-26'];
const DT = require('luxon').DateTime;
const tag = (iso) => DT.fromISO(`${iso}T10:00:00`, { zone: 'Europe/Berlin' });
for (const d of BUNDESWEIT_2027) {
	test(`istWerktag: bundesweiter Feiertag ${d} ist kein Werktag (ohne Bundesland)`, () => assert.equal(ia.istWerktag(tag(d), W(), fristen.feiertage), false));
}
const REGIONAL = [
	['2027-01-06', 'BY', 'NW'],
	['2027-01-06', 'BW', 'HE'],
	['2027-01-06', 'ST', 'SN'],
	['2027-03-08', 'BE', 'BB'],
	['2027-03-08', 'MV', 'SH'],
	['2027-05-27', 'NW', 'NI'],
	['2027-05-27', 'HE', 'HH'],
	['2027-05-27', 'RP', 'BE'],
	['2027-09-20', 'TH', 'SN'],
	['2027-11-01', 'BW', 'HE'],
	['2027-11-01', 'NW', 'NI'],
	['2027-11-17', 'SN', 'TH'],
];
for (const [d, ja, nein] of REGIONAL) {
	test(`istWerktag: ${d} in ${ja} frei, in ${nein} Werktag`, () => {
		assert.equal(ia.istWerktag(tag(d), W({ bundesland: ja }), fristen.feiertage), false);
		assert.equal(ia.istWerktag(tag(d), W({ bundesland: nein }), fristen.feiertage), true);
	});
	test(`istWerktag: ${d} ohne Bundesland ist Werktag`, () => assert.equal(ia.istWerktag(tag(d), W(), fristen.feiertage), true));
}
test('istWerktag: Mariä Himmelfahrt 15.08.2028 (Di) nur im Saarland frei', () => {
	assert.equal(ia.istWerktag(tag('2028-08-15'), W({ bundesland: 'SL' }), fristen.feiertage), false);
	assert.equal(ia.istWerktag(tag('2028-08-15'), W({ bundesland: 'BY' }), fristen.feiertage), true);
});
for (const d of ['2027-10-29', '2027-11-02']) {
	test(`istWerktag: Reformationstag nicht am ${d}`, () => assert.equal(ia.istWerktag(tag(d), W({ bundesland: 'NI' }), fristen.feiertage), true));
}
test('istWerktag: Reformationstag 31.10.2028 (Di) in NI frei', () => assert.equal(ia.istWerktag(tag('2028-10-31'), W({ bundesland: 'NI' }), fristen.feiertage), false));
test('istWerktag: Bundesland klein geschrieben wird erkannt', () => assert.equal(ia.istWerktag(tag('2027-01-06'), W({ bundesland: 'by' }), fristen.feiertage), false));
test('istWerktag: unbekanntes Bundesland → nur bundesweite Feiertage (kein Absturz)', () => {
	assert.equal(ia.istWerktag(tag('2027-01-06'), W({ bundesland: 'XX' }), fristen.feiertage), true);
	assert.equal(ia.istWerktag(tag('2027-01-01'), W({ bundesland: 'XX' }), fristen.feiertage), false);
});
for (const [d, wt] of [['2027-01-09', 'Samstag'], ['2027-01-10', 'Sonntag']]) {
	test(`istWerktag: ${wt} ${d} ist kein Werktag`, () => assert.equal(ia.istWerktag(tag(d), W(), fristen.feiertage), false));
}
for (const d of ['2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08', '2027-02-15', '2027-06-30']) {
	test(`istWerktag: normaler Werktag ${d}`, () => assert.equal(ia.istWerktag(tag(d), W(), fristen.feiertage), true));
}
test('istWerktag: Samstag zählt mit geschaeftszeiten.tage [1..6]', () => {
	assert.equal(ia.istWerktag(tag('2027-01-09'), W({ geschaeftszeiten: { tage: [1, 2, 3, 4, 5, 6], von: '08:00', bis: '17:00' } }), fristen.feiertage), true);
});
test('istWerktag: ungültige geschaeftszeiten.tage → Mo–Fr', () => {
	assert.equal(ia.istWerktag(tag('2027-01-09'), W({ geschaeftszeiten: { tage: ['x', 9], von: '08:00', bis: '17:00' } }), fristen.feiertage), false);
	assert.equal(ia.istWerktag(tag('2027-01-08'), W({ geschaeftszeiten: { tage: [], von: '08:00', bis: '17:00' } }), fristen.feiertage), true);
});
test('istWerktag: ohne feiertage-Funktion zählen nur Wochentage und freie_tage', () => {
	assert.equal(ia.istWerktag(tag('2027-01-01'), W(), undefined), true);
	assert.equal(ia.istWerktag(tag('2027-01-04'), W({ freie_tage: ['01-04'] }), undefined), false);
});

// freie Tage
const FREI = [
	[['12-24'], 2027, ['2027-12-24']],
	[['12-24', '12-31'], 2028, ['2028-12-24', '2028-12-31']],
	[['2027-05-07'], 2027, ['2027-05-07']],
	[['2027-05-07'], 2028, []],
	[['13-01'], 2027, []],
	[['x'], 2027, []],
	[[], 2027, []],
	[undefined, 2027, []],
	['12-24', 2027, []],
];
for (const [liste, jahr, erwartet] of FREI) {
	test(`freieTage(${JSON.stringify(liste)}, ${jahr}) → ${JSON.stringify(erwartet)}`, () => assert.deepEqual(ia.freieTage({ freie_tage: liste }, jahr), erwartet));
}
test('istWerktag: freier Tag 24.12. (jedes Jahr)', () => {
	assert.equal(ia.istWerktag(tag('2027-12-24'), W({ freie_tage: ['12-24'] }), fristen.feiertage), false);
	assert.equal(ia.istWerktag(tag('2027-12-24'), W(), fristen.feiertage), true);
});

// ================================================================ faelligWerktage
const FAELLIG = [
	// [Start (UTC), Tage, cfg-Zusatz, erwartete Ortszeit]
	['2026-12-14T09:00:00Z', 3, {}, '2026-12-17 10:00'], // Mo → Do
	['2026-12-16T09:00:00Z', 3, {}, '2026-12-21 10:00'], // Mi → Mo (Wochenende)
	['2026-12-18T15:00:00Z', 3, {}, '2026-12-23 16:00'], // Fr 16 Uhr → Mi
	['2026-12-19T09:00:00Z', 3, {}, '2026-12-23 10:00'], // Sa → Mi
	['2026-12-20T09:00:00Z', 1, {}, '2026-12-21 10:00'], // So → Mo
	['2026-12-23T15:00:00Z', 3, {}, '2026-12-29 16:00'], // über Weihnachten (24.12. ohne freie_tage ein Werktag)
	['2026-12-23T15:00:00Z', 3, { freie_tage: ['12-24', '12-31'] }, '2026-12-30 16:00'],
	['2026-12-28T09:00:00Z', 3, { freie_tage: ['12-31'] }, '2027-01-04 10:00'], // Silvester frei, Neujahr Feiertag
	['2026-04-02T08:00:00Z', 3, {}, '2026-04-09 10:00'], // Gründonnerstag → über Ostern
	['2026-04-30T08:00:00Z', 1, {}, '2026-05-04 10:00'], // 1. Mai (Fr) frei
	['2026-05-13T08:00:00Z', 1, {}, '2026-05-15 10:00'], // Himmelfahrt 14.05.
	['2026-05-22T08:00:00Z', 1, {}, '2026-05-26 10:00'], // Pfingstmontag 25.05.
	['2026-06-03T08:00:00Z', 1, { bundesland: 'NW' }, '2026-06-05 10:00'], // Fronleichnam 04.06. in NW
	['2026-06-03T08:00:00Z', 1, { bundesland: 'NI' }, '2026-06-04 10:00'], // nicht in NI
	['2026-10-02T08:00:00Z', 1, {}, '2026-10-05 10:00'], // Fr → Mo (3.10. ist Sa)
	['2026-12-14T05:00:00Z', 2, {}, '2026-12-16 08:00'], // 6 Uhr → Geschäftsbeginn
	['2026-12-14T19:00:00Z', 2, {}, '2026-12-16 17:00'], // 20 Uhr → Geschäftsschluss
	['2026-12-14T09:00:00Z', 10, {}, '2026-12-29 10:00'], // 10 Werktage über Weihnachten
	['2026-12-14T09:00:00Z', 10, { freie_tage: ['12-24', '12-31'] }, '2026-12-30 10:00'],
	['2026-12-14T09:00:00Z', 0, {}, '2026-12-14 10:00'], // 0 Tage, Werktag
	['2026-12-19T09:00:00Z', 0, {}, '2026-12-21 10:00'], // 0 Tage, Samstag → Montag
];
for (const [start, tage, extra, erwartet] of FAELLIG) {
	test(`faelligWerktage: ${start} + ${tage} WT ${JSON.stringify(extra)} → ${erwartet}`, () => {
		assert.equal(lokal(ia.faelligWerktage(start, tage, W(extra), fristen.feiertage)), erwartet);
	});
}
test('faelligWerktage: Zeitumstellung (Fr 27.03.2026 10 Uhr MEZ → Mo 30.03. 10 Uhr MESZ)', () => {
	assert.equal(lokal(ia.faelligWerktage('2026-03-27T09:00:00Z', 1, W(), fristen.feiertage)), '2026-03-30 10:00');
});
test('faelligWerktage: Samstagsbetrieb [1..6] zählt Samstag', () => {
	assert.equal(lokal(ia.faelligWerktage('2026-12-18T09:00:00Z', 1, W({ geschaeftszeiten: { tage: [1, 2, 3, 4, 5, 6], von: '08:00', bis: '17:00' } }), fristen.feiertage)), '2026-12-19 10:00');
});
test('faelligWerktage: ungültiger Start wirft', () => assert.throws(() => ia.faelligWerktage('kaputt', 3, W(), fristen.feiertage), /Ungültiger Zeitpunkt/));
test('faelligWerktage: ungültige Tage werfen', () => {
	assert.throws(() => ia.faelligWerktage('2026-12-14T09:00:00Z', -1, W(), fristen.feiertage), /Ungültige Tage/);
	assert.throws(() => ia.faelligWerktage('2026-12-14T09:00:00Z', 'x', W(), fristen.feiertage), /Ungültige Tage/);
});
test('faelligWerktage: jeder Tag frei → Fehler statt Endlosschleife', () => {
	const alle = [];
	for (let m = 1; m <= 12; m++) for (let d = 1; d <= 31; d++) alle.push(`${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
	assert.throws(() => ia.faelligWerktage('2026-12-14T09:00:00Z', 1, W({ freie_tage: alle }), fristen.feiertage), /Keine Werktage/);
});
test('faelligWerktage: Ergebnis immer an einem Werktag in den Geschäftszeiten (Stichprobe über ein Jahr)', () => {
	const cfg = W({ bundesland: 'BY', freie_tage: ['12-24', '12-31'] });
	for (let i = 0; i < 365; i += 3) {
		const start = new Date(Date.UTC(2026, 0, 1, 7 + (i % 13), 17) + i * 86400000).toISOString();
		for (const t of [1, 3, 5]) {
			const f = ia.faelligWerktage(start, t, cfg, fristen.feiertage);
			const d = DT.fromISO(f).setZone('Europe/Berlin');
			assert.equal(ia.istWerktag(d, cfg, fristen.feiertage), true, `${start}+${t} → ${f}`);
			const min = d.hour * 60 + d.minute;
			assert.ok(min >= 480 && min <= 1020, `${f} außerhalb 8–17 Uhr`);
			assert.ok(new Date(f) > new Date(start));
		}
	}
});
test('faelligWerktage: nie früher als die Kalendertage-Frist (Stichprobe)', () => {
	for (let i = 0; i < 200; i++) {
		const start = new Date(Date.UTC(2026, 0, 1, 9) + i * 86400000).toISOString();
		const w = new Date(ia.faelligWerktage(start, 3, W(), fristen.feiertage)).getTime();
		const k = new Date(angebote.faelligAm(start, 3, BASIS)).getTime();
		assert.ok(w >= k - 86400000, `${start}: Werktage ${w} deutlich vor Kalendertagen ${k}`);
	}
});

// ================================================================ faellig (Weiche Werktage/Kalendertage)
test('faellig: frist_art fehlt → Kalendertage wie bisher (rückwärtskompatibel)', () => {
	assert.equal(ia.faellig('2026-12-18T15:00:00Z', 3, BASIS, ZEIT), angebote.faelligAm('2026-12-18T15:00:00Z', 3, BASIS));
});
test("faellig: frist_art 'kalendertage' → Kalendertage", () => {
	assert.equal(ia.faellig('2026-12-18T15:00:00Z', 3, { ...BASIS, frist_art: 'kalendertage' }, ZEIT), angebote.faelligAm('2026-12-18T15:00:00Z', 3, BASIS));
});
test("faellig: frist_art 'werktage' → Werktage", () => assert.equal(lokal(ia.faellig('2026-12-18T15:00:00Z', 3, W(), ZEIT)), '2026-12-23 16:00'));
for (const x of [null, undefined, {}, { frist_art: 'Werktage' }, { frist_art: true }]) {
	test(`inWerktagen(${JSON.stringify(x)}) → false`, () => assert.equal(ia.inWerktagen(x), false));
}
test("inWerktagen({frist_art:'werktage'}) → true", () => assert.equal(ia.inWerktagen({ frist_art: 'werktage' }), true));

// ================================================================ frist mit Werktagen
test('frist (Werktage): ohne gültig bis → normale Werktage-Frist', () => {
	const f = ia.frist({ start: '2026-12-18T15:00:00Z', tage: 3, cfg: W(), gueltig_bis: '', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-23 16:00', 'normal']);
});
test('frist (Werktage): gültig bis Fr 18.12., 2 WT vorher → Mi 16.12. 12 Uhr', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 5, cfg: W(), gueltig_bis: '2026-12-18', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-16 12:00', 'ablauf']);
});
test('frist (Werktage): gültig bis Mo 21.12., 2 WT vorher → Do 17.12. (Wochenende zählt nicht)', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 10, cfg: W(), gueltig_bis: '2026-12-21', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-17 12:00', 'ablauf']);
});
test('frist (Werktage): gültig bis So, 0 WT vorher → letzter Werktag davor (Fr)', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 10, cfg: W({ vor_ablauf_tage: 0 }), gueltig_bis: '2026-12-20', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-18 12:00', 'ablauf']);
});
test('frist (Werktage): gültig bis nach Ostern zählt Ostermontag nicht', () => {
	// gültig bis Di 07.04.2026, 2 WT vorher: Mo 06.04. Feiertag, Fr 03.04. Feiertag → Do 02.04. (1) … Mi 01.04. (2)
	const f = ia.frist({ start: '2026-03-23T09:00:00Z', tage: 15, cfg: W(), gueltig_bis: '2026-04-07', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-04-01 12:00', 'ablauf']);
});
test('frist (Werktage): Ablauf später als normale Frist → normal', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 3, cfg: W(), gueltig_bis: '2027-01-31', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.equal(f.wegen, 'normal');
});
test('frist (Werktage): Ablauf weniger als 1 Tag nach Versand → normale Frist', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 3, cfg: W(), gueltig_bis: '2026-12-15', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-17 10:00', 'normal']);
});
test('frist (Werktage): großes Angebot früher', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 5, cfg: W({ grosse_angebote: { ab_betrag: 10000, tage: 2 } }), betrag: 20000, gueltig_bis: '', faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-16 10:00', 'gross']);
});
test('frist (Kalendertage): unverändert wie vorher', () => {
	const f = ia.frist({ start: '2026-12-14T09:00:00Z', tage: 5, cfg: BASIS, gueltig_bis: '2026-12-18', faelligAm: angebote.faelligAm });
	assert.deepEqual([lokal(f.faellig_am), f.wegen], ['2026-12-16 12:00', 'ablauf']);
});
test('vorAblaufWerktage: ungültiges Datum → null', () => assert.equal(ia.vorAblaufWerktage('2026-13-45', 2, W(), fristen.feiertage), null));

// ================================================================ Nodes
const mitW = (extra = {}) => ({ ...h.EINSTELLUNGEN, frist_art: 'werktage', bundesland: '', freie_tage: [], ...extra });

test('Einstellungen: Vorlage enthält frist_art werktage, bundesland, freie_tage', () => {
	const c = h.node(wf, 'Einstellungen').parameters.jsCode;
	assert.match(c, /frist_art: 'werktage'/);
	assert.match(c, /bundesland: ''/);
	assert.match(c, /freie_tage: \[\]/);
});
const GUELTIG = [
	{ frist_art: 'werktage' },
	{ frist_art: 'kalendertage' },
	{ bundesland: 'BY' },
	{ bundesland: 'nw' },
	{ bundesland: '' },
	{ freie_tage: ['12-24', '12-31', '2027-05-07'] },
	{ freie_tage: [] },
	{ geschaeftszeiten: { tage: [1, 2, 3, 4, 5, 6], von: '08:00', bis: '17:00' } },
];
for (const extra of GUELTIG) {
	test(`Einstellungen: gültig ${JSON.stringify(extra)}`, async () => {
		const [o] = await h.einstellungen(wf, { werte: mitW(extra) });
		assert.ok(o.cfg);
	});
}
test('Einstellungen: alte Kopie ohne neue Felder bleibt gültig (Kalendertage)', async () => {
	const [o] = await h.einstellungen(wf, { werte: h.EINSTELLUNGEN });
	assert.equal(o.cfg.frist_art, undefined);
	assert.equal(ia.inWerktagen(o.cfg), false);
});
const UNGUELTIG = [
	[{ frist_art: 'Werktage' }, 'frist_art'],
	[{ frist_art: 'tage' }, 'frist_art'],
	[{ frist_art: '' }, 'frist_art'],
	[{ bundesland: 'XX' }, 'bundesland'],
	[{ bundesland: 'Bayern' }, 'bundesland'],
	[{ freie_tage: '12-24' }, 'freie_tage'],
	[{ freie_tage: ['24.12.'] }, 'freie_tage'],
	[{ freie_tage: ['13-01'] }, 'freie_tage'],
	[{ freie_tage: ['12-32'] }, 'freie_tage'],
	[{ freie_tage: ['2027-5-7'] }, 'freie_tage'],
	[{ geschaeftszeiten: { tage: [], von: '08:00', bis: '17:00' } }, 'geschaeftszeiten.tage'],
	[{ geschaeftszeiten: { tage: [0, 1], von: '08:00', bis: '17:00' } }, 'geschaeftszeiten.tage'],
	[{ geschaeftszeiten: { tage: [8], von: '08:00', bis: '17:00' } }, 'geschaeftszeiten.tage'],
	[{ geschaeftszeiten: { tage: '1-5', von: '08:00', bis: '17:00' } }, 'geschaeftszeiten.tage'],
];
for (const [extra, feld] of UNGUELTIG) {
	test(`Einstellungen: ungültig ${JSON.stringify(extra)} → Fehler nennt ${feld}`, async () => {
		await assert.rejects(h.einstellungen(wf, { werte: mitW(extra) }), new RegExp(feld.replace('.', '\\.')));
	});
}

// Antwortsuche vorbereiten
test('Antwortsuche vorbereiten: Kopfzeilen-Filter mit Message-ID des Angebots', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile()], { Einstellungen: h.einst() });
	assert.equal(o.filter_kopfzeile, "singleValueExtendedProperties/any(ep: ep/id eq 'String 0x1042' and ep/value eq '<angebot-1@firma.de>')");
});
test('Antwortsuche vorbereiten: Betreff-Suche nach aussagekräftigem Wort', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile()], { Einstellungen: h.einst() });
	assert.equal(o.suche_betreff, '"subject:transport"');
});
test('Antwortsuche vorbereiten: Betreff-Suche nach Angebotsnummer', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ betreff: 'Ihr Angebot AN-2026-4711' })], { Einstellungen: h.einst() });
	assert.equal(o.suche_betreff, '"subject:4711"');
});
test('Antwortsuche vorbereiten: kein Suchbegriff → leer', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ betreff: 'AW:' })], { Einstellungen: h.einst() });
	assert.equal(o.suche_betreff, '');
});
test('Antwortsuche vorbereiten: ohne Message-ID → Platzhalter-Filter (trifft nichts)', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ angebot_message_id: '' })], { Einstellungen: h.einst() });
	assert.match(o.filter_kopfzeile, /keine-id@example\.invalid/);
});
test('Antwortsuche vorbereiten: Empfänger-Adressen für die Zuordnung', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile()], { Einstellungen: h.einst() });
	assert.deepEqual(o.empfaenger, ['max@example.com', 'einkauf@example.com']);
});

// Entscheiden mit neuen Quellen
const daten = (extra = {}) => ({
	Einstellungen: h.einst('2026-12-17T10:00:00.000Z'),
	'Angebot lesen': h.zeile(),
	'Antwortsuche vorbereiten': { empfaenger: ['max@example.com', 'einkauf@example.com'] },
	'Verlauf lesen': h.graphAntwort([]),
	...extra,
});
test('Entscheiden: Antwort per Kopfzeile mit geändertem Betreff → beantwortet (antwort_ueber kopfzeile)', async () => {
	const m = h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { subject: 'Neue Frage zu Ihrer Mail' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Antworten per Kopfzeile lesen': h.graphAntwort([m]) }));
	assert.equal(o.weg, 'speichern');
	assert.equal(o.kategorie, 'beantwortet');
	assert.equal(o.antwort_ueber, 'kopfzeile');
});
test('Entscheiden: Kollege des Kunden antwortet mit geändertem Betreff → beantwortet (antwort_ueber betreff)', async () => {
	const m = h.mailVon('chefin@example.com', '2026-12-15T08:00:00Z', { subject: 'WG: AW: Angebot Transport Köln – Bonn' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Betreff-Suche lesen': h.graphAntwort([m]) }));
	assert.equal(o.kategorie, 'beantwortet');
	assert.equal(o.antwort_ueber, 'betreff');
});
test('Entscheiden: fremde Firma mit ähnlichem Betreff → nicht beantwortet', async () => {
	const m = h.mailVon('x@fremd.de', '2026-12-15T08:00:00Z', { subject: 'AW: Angebot Transport Köln – Bonn' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Betreff-Suche lesen': h.graphAntwort([m]) }));
	assert.equal(o.weg, 'nachfassen');
});
test('Entscheiden: Abwesenheitsnotiz per Kopfzeile → nicht beantwortet', async () => {
	const m = h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { subject: 'Automatische Antwort: Angebot Transport Köln – Bonn' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Antworten per Kopfzeile lesen': h.graphAntwort([m]) }));
	assert.equal(o.weg, 'nachfassen');
});
test('Entscheiden: Kopfzeile/Suche mit Fehler (400) → wie bisher nur Verlauf und Empfänger', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Antworten per Kopfzeile lesen': { statusCode: 400, body: { error: {} } }, 'Betreff-Suche lesen': { statusCode: 400, body: {} } }));
	assert.equal(o.weg, 'nachfassen');
});
test('Entscheiden: Unzustellbar-Meldung per Kopfzeile → unzustellbar', async () => {
	const m = h.mailVon('mailer-daemon@example.com', '2026-12-15T08:00:00Z', { subject: 'Unzustellbar: Angebot Transport Köln – Bonn' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Antworten per Kopfzeile lesen': h.graphAntwort([m]) }));
	assert.equal(o.weg, 'unzustellbar');
});
test('Entscheiden: selbst nachgefasst (neuer Verlauf, Betreff passt) → neue Frist in Werktagen', async () => {
	const eigen = h.mailVon('kollege@firma.de', '2026-12-16T09:00:00Z', { subject: 'Angebot Transport Köln – Bonn', toRecipients: [{ emailAddress: { address: 'max@example.com' } }] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ Einstellungen: h.einst('2026-12-17T10:00:00.000Z', mitW()), 'Betreff-Suche lesen': h.graphAntwort([eigen]) }));
	assert.equal(o.grund, 'selbst_nachgefasst');
	// Mi 16.12. 10 Uhr + 3 Werktage → Mo 21.12. 10 Uhr
	assert.equal(lokal(o.aenderung.faellig_am), '2026-12-21 10:00');
});
test('Entscheiden: selbst nachgefasst in Kalendertagen (ohne frist_art) wie bisher', async () => {
	const eigen = h.mailVon('kollege@firma.de', '2026-12-16T09:00:00Z', { toRecipients: [{ emailAddress: { address: 'max@example.com' } }] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], daten({ 'Verlauf lesen': h.graphAntwort([eigen]) }));
	assert.equal(o.aenderung.faellig_am, angebote.faelligAm('2026-12-16T09:00:00Z', 3, h.cfg()));
});

// Angebot prüfen und Fortschreiben in Werktagen
test('Fortschreiben (Daten): nächste Runde in Werktagen', async () => {
	const werte = mitW({ anzahl: 2 });
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], {
		Einstellungen: h.einst('2026-12-18T15:00:00.000Z', werte),
		'Angebot lesen': h.zeile(),
		'Meldung bauen': { entwurf_id: 'e1' },
	});
	assert.equal(o.status, 'offen');
	assert.equal(lokal(o.faellig_am), '2026-12-23 16:00');
});
test('Fortschreiben (Daten): Kalendertage wie bisher', async () => {
	const werte = { ...h.EINSTELLUNGEN, anzahl: 2 };
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], {
		Einstellungen: h.einst('2026-12-18T15:00:00.000Z', werte),
		'Angebot lesen': h.zeile(),
		'Meldung bauen': { entwurf_id: 'e1' },
	});
	assert.equal(o.faellig_am, angebote.faelligAm('2026-12-18T15:00:00.000Z', 3, h.cfg(werte)));
});
test('Fortschreiben (Daten): letzte Runde → abgeschlossen, keine Frist', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], {
		Einstellungen: h.einst('2026-12-18T15:00:00.000Z', mitW()),
		'Angebot lesen': h.zeile(),
		'Meldung bauen': { entwurf_id: 'e1' },
	});
	assert.equal(o.status, 'nachgefasst');
	assert.equal(o.faellig_am, undefined);
});

// Aufbau
test('Aufbau: Kopfzeile und Betreff-Suche liegen zwischen Verlauf und Empfänger-Antworten', () => {
	const nach = (n) => wf.connections[n].main[0].map((c) => c.node);
	assert.deepEqual(nach('Verlauf lesen'), ['Antworten per Kopfzeile lesen']);
	assert.deepEqual(nach('Antworten per Kopfzeile lesen'), ['Betreff-Suche lesen']);
	assert.deepEqual(nach('Betreff-Suche lesen'), ['Empfänger-Antworten lesen']);
	assert.deepEqual(nach('Empfänger-Antworten lesen'), ['Entscheiden']);
});
for (const name of ['Antworten per Kopfzeile lesen', 'Betreff-Suche lesen']) {
	test(`Aufbau: ${name} – Outlook-Credential, GET, Fehler nie hart, nur einmal`, () => {
		const n = h.node(wf, name);
		assert.equal(n.parameters.method, 'GET');
		assert.equal(n.parameters.nodeCredentialType, 'microsoftOutlookOAuth2Api');
		assert.equal(n.parameters.options.response.response.neverError, true);
		assert.equal(n.executeOnce, true);
		assert.notEqual(n.retryOnFail, true);
		const sel = n.parameters.queryParameters.parameters.find((p) => p.name === '$select').value;
		for (const f of ['from', 'receivedDateTime', 'isDraft', 'subject', 'bodyPreview', 'toRecipients', 'ccRecipients']) assert.ok(sel.split(',').includes(f), f);
	});
}
test('Aufbau: Betreff-Suche nutzt $search mit Ersatzbegriff, wenn keiner da ist', () => {
	const p = h.node(wf, 'Betreff-Suche lesen').parameters.queryParameters.parameters;
	assert.match(p.find((x) => x.name === '$search').value, /suche_betreff/);
	assert.match(p.find((x) => x.name === '$search').value, /keinsuchbegriffvorhanden/);
});
test('Aufbau: Kopfzeile nutzt $filter aus Antwortsuche vorbereiten', () => {
	assert.match(h.node(wf, 'Antworten per Kopfzeile lesen').parameters.queryParameters.parameters.find((x) => x.name === '$filter').value, /filter_kopfzeile/);
});
for (const name of ['Angebot prüfen', 'Entscheiden', 'Fortschreiben (Daten)']) {
	test(`Aufbau: ${name} bettet fristen (Feiertage) ein`, () => assert.match(h.node(wf, name).parameters.jsCode, /eingebettet aus src\/fristen\.js/));
}
test('Aufbau: Entscheiden bettet ipsVerlauf ein', () => assert.match(h.node(wf, 'Entscheiden').parameters.jsCode, /eingebettet aus src\/ipsVerlauf\.js/));
