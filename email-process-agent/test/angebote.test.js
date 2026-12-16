'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');
const fristen = require('../src/fristen');
const entwurf = require('../src/entwurf');

const PROP = 'String {00020329-0000-0000-C000-000000000046} Name EPA-Freigabe-ID';
const CFG = {
	zeitzone: 'Europe/Berlin',
	geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' },
	feiertage_region: 'NW',
	zusaetzliche_feiertage: [],
	anrede_stil: 'Sie',
	sprache: 'de',
	signatur: 'Mit freundlichen Grüßen\nIhr Team',
	ki_hinweistext: 'KI-Hinweis.',
};
const ANGEBOTE = { aktiv: true, vorgangstyp: 'transport', tage: 3, anzahl: 1 };
const VORGANG = { vorgangs_id: 'V-2026-0011', vorgangstyp: 'transport', absender_adresse: 'kunde@example.com', absender_name: 'Max Muster', betreff: 'Transport Köln – Bonn' };
const mail = (extra = {}) => ({
	conversationId: 'conv-1',
	internetMessageId: '<a@b>',
	subject: 'AW: Transport Köln – Bonn',
	sentDateTime: '2026-12-14T10:00:00Z',
	toRecipients: [{ emailAddress: { address: 'Kunde@Example.com' } }],
	uniqueBody: { content: 'Guten Tag, anbei unser Angebot: 450,00 € netto zzgl. MwSt.' },
	...extra,
});

test('istAngebot: Betrag, Anhang, Rückfrage ohne Betrag', () => {
	assert.equal(a.istAngebot({ betreff: 'AW: Anfrage', inhalt: 'Unser Angebot: 450,00 € netto' }).angebot, true);
	assert.equal(a.istAngebot({ betreff: 'AW: Anfrage', inhalt: 'Der Preis beträgt EUR 1.200 zzgl. MwSt.' }).angebot, true);
	assert.equal(a.istAngebot({ betreff: 'AW: Anfrage', inhalt: 'Anbei erhalten Sie die gewünschten Unterlagen.', anhaenge: [{ name: 'Angebot_4711.pdf' }] }).angebot, true);
	assert.equal(a.istAngebot({ betreff: 'AW: Anfrage', inhalt: 'Für ein Angebot benötigen wir noch das Gewicht und den Preisrahmen.' }).angebot, false);
	assert.equal(a.istAngebot({ betreff: 'AW: Anfrage', inhalt: 'Wir melden uns morgen telefonisch.' }).angebot, false);
	assert.equal(a.istAngebot({ betreff: 'RE: Request', inhalt: 'Please find our quotation: 300 EUR net.' }).angebot, true);
});

test('erfassungPruefen: nur erstes Angebot an den Kunden, nicht vom Agenten', () => {
	const p = (extra = {}) => a.erfassungPruefen({ angebote: ANGEBOTE, vorgang: VORGANG, mail: mail(), anhaenge: [], vorhandene: [], propId: PROP, ...extra });
	assert.deepEqual(p(), { erfassen: true, grund: 'angebot', gruende: ['Wort Angebot', 'Betrag in Euro', 'Preisangabe'] });
	assert.equal(p({ angebote: null }).grund, 'aus');
	assert.equal(p({ vorgang: null }).grund, 'kein_vorgang');
	assert.equal(p({ vorgang: { ...VORGANG, vorgangstyp: 'bestellung' } }).grund, 'andere_art');
	assert.equal(p({ vorhandene: [{ angebot_id: 'A-1' }] }).grund, 'schon_erfasst');
	assert.equal(p({ mail: mail({ singleValueExtendedProperties: [{ id: PROP, value: 'F-1' }] }) }).grund, 'vom_agenten');
	assert.equal(p({ mail: mail({ toRecipients: [{ emailAddress: { address: 'kollege@firma.de' } }] }) }).grund, 'anderer_empfaenger');
	assert.equal(p({ mail: mail({ ccRecipients: [{ emailAddress: { address: 'kunde@example.com' } }], toRecipients: [] }) }).erfassen, true);
	assert.equal(p({ mail: mail({ uniqueBody: { content: 'Wir melden uns morgen.' } }) }).grund, 'kein_angebot');
	assert.equal(p({ mail: mail({ isDraft: true }) }).grund, 'entwurf');
});

test('faelligAm: 3 Werktage, Wochenende und Feiertag übersprungen', () => {
	// Mo 14.12.2026 11:00 Berlin -> Do 17.12.2026 11:00
	assert.equal(a.faelligAm('2026-12-14T10:00:00Z', 3, CFG, fristen), '2026-12-17T10:00:00.000Z');
	// Do 17.12. 11:00 -> Di 22.12. 11:00 (Wochenende)
	assert.equal(a.faelligAm('2026-12-17T10:00:00Z', 3, CFG, fristen), '2026-12-22T10:00:00.000Z');
	// Mi 23.12. 11:00 -> Di 29.12. 11:00 (24.12. ist Arbeitstag, 25./26.12. Feiertage, Wochenende)
	assert.equal(a.faelligAm('2026-12-23T10:00:00Z', 3, CFG, fristen), '2026-12-29T10:00:00.000Z');
});

test('antwortErhalten: nur fremde, eingegangene Mails nach dem Angebot', () => {
	const seit = '2026-12-14T10:00:00Z';
	const m = (von, zeit, extra = {}) => ({ from: { emailAddress: { address: von } }, receivedDateTime: zeit, ...extra });
	assert.equal(a.antwortErhalten([m('demo@firma.de', '2026-12-15T09:00:00Z')], 'Demo@firma.de', seit), false);
	assert.equal(a.antwortErhalten([m('kunde@example.com', '2026-12-13T09:00:00Z')], 'demo@firma.de', seit), false);
	assert.equal(a.antwortErhalten([m('kunde@example.com', '2026-12-15T09:00:00Z', { isDraft: true })], 'demo@firma.de', seit), false);
	assert.equal(a.antwortErhalten([m('kunde@example.com', '2026-12-15T09:00:00Z')], 'demo@firma.de', seit), true);
});

test('nachfassText: Sie, Du, Englisch, zweite Runde; mit Signatur und KI-Hinweis', () => {
	const sie = a.nachfassText({ config: CFG, name: 'Max Muster', gesendet_am: '2026-12-14T10:00:00Z', referenz: 'Ihre Vorgangsnummer: V-2026-0011 – bitte bei Rückfragen angeben.', nr: 1, entwurf });
	assert.equal(sie.text, 'Guten Tag Max Muster,\n\nwir wollten kurz nachfragen, ob Sie unser Angebot vom 14.12.2026 erhalten haben. Haben Sie noch Fragen dazu, oder können wir noch etwas für Sie tun?\n\nWir freuen uns auf Ihre Rückmeldung.');
	assert.match(sie.html, /Ihr Team/);
	assert.match(sie.html, /KI-Hinweis\./);
	assert.match(sie.html, /V-2026-0011/);
	const du = a.nachfassText({ config: { ...CFG, anrede_stil: 'Du' }, name: '', gesendet_am: '2026-12-14T10:00:00Z', nr: 2, entwurf });
	assert.match(du.text, /^Hallo,\n\nwir melden uns noch einmal wegen unseres Angebots vom 14\.12\.2026\. Ist es für dich/);
	const en = a.nachfassText({ config: { ...CFG, sprache: 'en' }, name: 'John Doe', gesendet_am: '2026-12-14T10:00:00Z', nr: 1, entwurf });
	assert.match(en.text, /^Dear John Doe,\n\nwe wanted to briefly check whether you received our offer of 14 December 2026\./);
});

test('karteHtml: Daten escaped, Link nur bei https und angelegtem Entwurf', () => {
	const h = a.karteHtml({ vorgang: { ...VORGANG, absender_name: 'Max <b>Muster</b>' }, gesendet_am: '2026-12-14T10:00:00Z', tage: 3, nr: 1, anzahl: 1, entwurf_link: 'https://outlook.office365.com/owa/?ItemID=x', entwurf_ok: true });
	assert.match(h, /Angebot unbeantwortet/);
	assert.match(h, /Max &lt;b&gt;Muster&lt;\/b&gt;/);
	assert.match(h, /seit 3 Werktagen keine Antwort/);
	assert.match(h, /<a href="https:\/\/outlook\.office365\.com/);
	const ohne = a.karteHtml({ vorgang: VORGANG, gesendet_am: '2026-12-14T10:00:00Z', tage: 1, nr: 1, anzahl: 1, entwurf_link: 'javascript:alert(1)', entwurf_ok: true });
	assert.doesNotMatch(ohne, /<a /);
	assert.match(ohne, /seit 1 Werktag keine/);
	assert.match(a.karteHtml({ vorgang: VORGANG, gesendet_am: '2026-12-14T10:00:00Z', tage: 3, entwurf_ok: false }), /konnte nicht angelegt werden/);
});

test('neueZeile, entscheiden, nachNachfassen', () => {
	const z = a.neueZeile({ kunde_id: 'k1', vorgang: VORGANG, mail: mail(), angebote: ANGEBOTE, cfg: CFG, fristen, angebot_id: 'A-1' });
	assert.equal(z.status, 'offen');
	assert.equal(z.faellig_am, '2026-12-17T10:00:00.000Z');
	assert.equal(z.conversation_id, 'conv-1');
	const e = (extra) => a.entscheiden({ zeile: z, angebote: ANGEBOTE, vorgang: VORGANG, jetzt: '2026-12-17T11:00:00Z', im_dienst: true, beantwortet: false, ...extra });
	assert.equal(e().weg, 'nachfassen');
	assert.equal(e({ beantwortet: true }).weg, 'beantwortet');
	assert.equal(e({ jetzt: '2026-12-16T11:00:00Z' }).weg, 'warten');
	assert.equal(e({ im_dienst: false }).weg, 'warten');
	assert.equal(e({ angebote: null }).weg, 'beenden');
	assert.equal(e({ vorgang: null }).weg, 'beenden');
	assert.equal(e({ zeile: { ...z, status: 'beantwortet' } }).weg, 'beenden');
	const fertig = a.nachNachfassen({ zeile: z, angebote: ANGEBOTE, cfg: CFG, fristen, jetzt: '2026-12-17T11:00:00Z', entwurf_id: 'E1', aufbewahrung_tage: 30 });
	assert.equal(fertig.status, 'nachgefasst');
	assert.equal(fertig.nachfass_nr, 1);
	assert.equal(fertig.loeschen_ab, '2027-01-16T11:00:00.000Z');
	const weiter = a.nachNachfassen({ zeile: z, angebote: { ...ANGEBOTE, anzahl: 2 }, cfg: CFG, fristen, jetzt: '2026-12-17T11:00:00Z', entwurf_id: 'E1' });
	assert.equal(weiter.status, 'offen');
	assert.equal(weiter.faellig_am, '2026-12-22T11:00:00.000Z');
});
