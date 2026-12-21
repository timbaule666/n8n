'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');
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
const ANGEBOTE = { aktiv: true, tage: 3, anzahl: 1 };
const POSTFACH = 'demo@firma.de';
const mail = (extra = {}) => ({
	conversationId: 'conv-1',
	internetMessageId: '<a@b>',
	subject: 'Angebot Transport Köln – Bonn',
	sentDateTime: '2026-12-14T10:00:00Z',
	toRecipients: [{ emailAddress: { address: 'Kunde@Example.com', name: 'Max Muster' } }, { emailAddress: { address: 'kollege@firma.de', name: 'Kollege' } }],
	ccRecipients: [{ emailAddress: { address: 'einkauf@example.com', name: 'einkauf@example.com' } }],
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

test('externeEmpfaenger: nur andere Domain, An/Cc getrennt, ohne Doppelte', () => {
	const e = a.externeEmpfaenger(mail({ ccRecipients: [{ emailAddress: { address: 'kunde@example.com' } }, { emailAddress: { address: 'einkauf@example.com', name: '' } }] }), POSTFACH);
	assert.deepEqual(e, { an: [{ adresse: 'kunde@example.com', name: 'Max Muster' }], cc: [{ adresse: 'einkauf@example.com', name: '' }] });
	assert.deepEqual(a.externeEmpfaenger(mail({ toRecipients: [{ emailAddress: { address: 'kollege@FIRMA.de' } }], ccRecipients: [] }), POSTFACH), { an: [], cc: [] });
});

test('erfassungPruefen: jedes Angebot an Externe, nur das erste im Mailverlauf, nicht vom Agenten, ohne Vorgang', () => {
	const p = (extra = {}) => a.erfassungPruefen({ angebote: ANGEBOTE, postfach: POSTFACH, mail: mail(), anhaenge: [], vorhandene: [], propId: PROP, ...extra });
	const ok = p();
	assert.equal(ok.erfassen, true);
	assert.deepEqual(ok.gruende, ['Wort Angebot', 'Betrag in Euro', 'Preisangabe']);
	assert.deepEqual(ok.empfaenger.an.map((r) => r.adresse), ['kunde@example.com']);
	assert.deepEqual(ok.empfaenger.cc.map((r) => r.adresse), ['einkauf@example.com']);
	assert.equal(p({ angebote: null }).grund, 'aus');
	assert.equal(p({ vorhandene: [{ angebot_id: 'A-1' }] }).grund, 'schon_erfasst');
	assert.equal(p({ mail: mail({ singleValueExtendedProperties: [{ id: PROP, value: 'F-1' }] }) }).grund, 'vom_agenten');
	assert.equal(p({ mail: mail({ toRecipients: [{ emailAddress: { address: 'kollege@firma.de' } }], ccRecipients: [] }) }).grund, 'kein_externer_empfaenger');
	assert.equal(p({ mail: mail({ uniqueBody: { content: 'Wir melden uns morgen.' }, subject: 'Termin' }) }).grund, 'kein_angebot');
	assert.equal(p({ mail: mail({ isDraft: true }) }).grund, 'entwurf');
	assert.equal(p({ mail: mail({ conversationId: '' }) }).grund, 'keine_mail');
});

test('faelligAm: spätestens 3 Kalendertage, auch am Wochenende, nie nachts', () => {
	// Mo 14.12.2026 11:00 Berlin -> Do 17.12. 11:00
	assert.equal(a.faelligAm('2026-12-14T10:00:00Z', 3, CFG), '2026-12-17T10:00:00.000Z');
	// Do 17.12. 11:00 -> So 20.12. 11:00 (Wochenende zählt mit)
	assert.equal(a.faelligAm('2026-12-17T10:00:00Z', 3, CFG), '2026-12-20T10:00:00.000Z');
	// Mo 14.12. 19:30 Berlin (nach 17:00) -> Do 17.12. 17:00 (vorgezogen, nicht später)
	assert.equal(a.faelligAm('2026-12-14T18:30:00Z', 3, CFG), '2026-12-17T16:00:00.000Z');
	// Mo 14.12. 06:00 Berlin (vor 08:00) -> Mi 16.12. 17:00
	assert.equal(a.faelligAm('2026-12-14T05:00:00Z', 3, CFG), '2026-12-16T16:00:00.000Z');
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

test('karteHtml: Empfänger und Betreff escaped, Link nur bei https und angelegtem Entwurf', () => {
	const zeile = a.neueZeile({ kunde_id: 'k1', mail: mail({ subject: 'Angebot <b>X</b>' }), empfaenger: { an: [{ adresse: 'kunde@example.com', name: 'Max <b>Muster</b>' }], cc: [] }, angebote: ANGEBOTE, cfg: CFG, angebot_id: 'A-1' });
	const h = a.karteHtml({ zeile, tage: 3, nr: 1, anzahl: 1, entwurf_link: 'https://outlook.office365.com/owa/?ItemID=x', entwurf_ok: true });
	assert.match(h, /Angebot unbeantwortet/);
	assert.match(h, /Max &lt;b&gt;Muster&lt;\/b&gt; &lt;kunde@example\.com&gt;/);
	assert.match(h, /Betreff: Angebot &lt;b&gt;X&lt;\/b&gt;/);
	assert.match(h, /seit 3 Tagen keine Antwort/);
	assert.match(h, /<a href="https:\/\/outlook\.office365\.com/);
	const ohne = a.karteHtml({ zeile, tage: 1, nr: 1, anzahl: 1, entwurf_link: 'javascript:alert(1)', entwurf_ok: true });
	assert.doesNotMatch(ohne, /<a /);
	assert.match(ohne, /seit 1 Tag keine/);
	assert.match(a.karteHtml({ zeile, tage: 3, entwurf_ok: false }), /konnte nicht angelegt werden/);
});

test('neueZeile, empfaengerLesen, entscheiden, nachNachfassen', () => {
	const e = a.externeEmpfaenger(mail(), POSTFACH);
	const z = a.neueZeile({ kunde_id: 'k1', mail: mail(), empfaenger: e, angebote: ANGEBOTE, cfg: CFG, angebot_id: 'A-1' });
	assert.equal(z.status, 'offen');
	assert.equal(z.vorgangs_id, '');
	assert.equal(z.faellig_am, '2026-12-17T10:00:00.000Z');
	assert.equal(z.conversation_id, 'conv-1');
	assert.equal(z.betreff, 'Angebot Transport Köln – Bonn');
	assert.deepEqual(a.empfaengerLesen(z), e);
	assert.deepEqual(a.empfaengerLesen({ empfaenger: '{kaputt' }), { an: [], cc: [] });
	const ent = (extra) => a.entscheiden({ zeile: z, angebote: ANGEBOTE, jetzt: '2026-12-17T11:00:00Z', beantwortet: false, ...extra });
	assert.equal(ent().weg, 'nachfassen');
	assert.equal(ent({ jetzt: '2026-12-20T11:00:00Z' }).weg, 'nachfassen');
	assert.equal(ent({ beantwortet: true }).weg, 'beantwortet');
	assert.equal(ent({ jetzt: '2026-12-16T11:00:00Z' }).weg, 'warten');
	assert.equal(ent({ angebote: null }).weg, 'beenden');
	assert.equal(ent({ zeile: { ...z, status: 'beantwortet' } }).weg, 'beenden');
	const fertig = a.nachNachfassen({ zeile: z, angebote: ANGEBOTE, cfg: CFG, jetzt: '2026-12-17T11:00:00Z', entwurf_id: 'E1', aufbewahrung_tage: 30 });
	assert.equal(fertig.status, 'nachgefasst');
	assert.equal(fertig.nachfass_nr, 1);
	assert.equal(fertig.loeschen_ab, '2027-01-16T11:00:00.000Z');
	const weiter = a.nachNachfassen({ zeile: z, angebote: { ...ANGEBOTE, anzahl: 2 }, cfg: CFG, jetzt: '2026-12-17T11:00:00Z', entwurf_id: 'E1' });
	assert.equal(weiter.status, 'offen');
	assert.equal(weiter.faellig_am, '2026-12-20T11:00:00.000Z');
});

test('followUpKarte: Aufbau nach Vorgabe, Datum und Uhrzeit in der Zone des Kunden, Knöpfe direkt zum Entwurf', () => {
	const zeile = { gesendet_am: '2026-12-16T18:12:41Z', empfaenger: JSON.stringify({ an: [{ adresse: 'kunde@example.com', name: 'Max Muster' }], cc: [{ adresse: 'einkauf@example.com', name: '' }] }) };
	const id = 'AAMkADU5ZjRkZjdh+LWZi/MGEtNGZiMy1iOTg4AAA=';
	const { karte, html } = a.followUpKarte({ zeile, zone: 'Europe/Berlin', jetzt: '2026-12-19T16:00:00Z', entwurf_id: id });
	const t = karte.body.map((b) => b.text);
	assert.equal(t[0], 'Angebot unbeantwortet - Follow Up bereit zum Verschicken');
	assert.equal(karte.body[0].color, 'good');
	assert.equal(t[1], 'Das Angebot wurde am 16.12.2026 um 19:12 Uhr verschickt und ist seit 3 Tagen unbeantwortet.');
	assert.equal(t[2], 'Empfänger: Max Muster kunde@example.com, einkauf@example.com');
	assert.equal(t[3], 'Der Follow Up Entwurf liegt bereit zum Bearbeiten und Versenden im Mailverlauf.');
	assert.deepEqual(karte.actions.map((x) => x.title), ['In Outlook-App öffnen (Handy)', 'In Outlook öffnen (PC)']);
	assert.equal(karte.actions[0].url, 'ms-outlook://emails/message/open?restID=' + encodeURIComponent(id));
	assert.equal(karte.actions[1].url, 'https://outlook.office.com/mail/deeplink/read/' + encodeURIComponent(id) + '?ItemID=' + encodeURIComponent(id) + '&exvsurl=1');
	assert.match(html, /^<b>Angebot unbeantwortet - Follow Up/);
	const kurz = a.followUpKarte({ zeile, zone: 'Europe/Berlin', jetzt: '2026-12-16T18:20:00Z', entwurf_id: 'x"><script>' });
	assert.match(kurz.karte.body[1].text, /seit 1 Tag unbeantwortet/);
	assert.equal(kurz.karte.actions, undefined);
});

test('kundenAntwort: neueste echte Antwort von außen mit ID; Kollegen, Abwesenheit, NDR, Entwurf, alt, ohne ID zählen nicht', () => {
	const v = (adr, name = '') => ({ emailAddress: { address: adr, name } });
	const P = 'angebote@mueller-shk.example';
	const S = '2026-12-14T10:00:00Z';
	const ms = [
		{ id: 'a1', from: v('kunde@firma.example', 'Erika'), receivedDateTime: '2026-12-15T09:00:00Z', subject: 'AW: Angebot' },
		{ id: 'a2', from: v('kunde@firma.example', 'Erika'), receivedDateTime: '2026-12-16T09:00:00Z', subject: 'AW: Angebot' },
		{ id: 'k1', from: v('chef@mueller-shk.example'), receivedDateTime: '2026-12-17T09:00:00Z', subject: 'AW: Angebot' },
		{ id: 'n1', from: v('kunde@firma.example'), receivedDateTime: '2026-12-17T10:00:00Z', subject: 'Automatische Antwort: Angebot' },
		{ id: 'd1', from: v('MAILER-DAEMON@mx.example'), receivedDateTime: '2026-12-17T11:00:00Z', subject: 'Unzustellbar: Angebot' },
		{ id: 'e1', from: v('kunde@firma.example'), receivedDateTime: '2026-12-17T12:00:00Z', subject: 'AW', isDraft: true },
		{ id: 'alt', from: v('kunde@firma.example'), receivedDateTime: '2026-12-13T12:00:00Z', subject: 'Anfrage' },
		{ from: v('kunde@firma.example'), receivedDateTime: '2026-12-18T12:00:00Z', subject: 'AW: ohne id' },
	];
	assert.deepEqual(a.kundenAntwort({ messages: ms, postfach: P, seit: S }), { id: 'a2', adresse: 'kunde@firma.example', name: 'Erika', zeit: '2026-12-16T09:00:00.000Z', categories: [] });
	assert.equal(a.kundenAntwort({ messages: ms.slice(2), postfach: P, seit: S }), null);
	assert.equal(a.kundenAntwort({ messages: null, postfach: P, seit: S }), null);
	assert.equal(a.kundenAntwort({ messages: ms, postfach: P, seit: 'kaputt' }), null);
});
test('bestaetigungText: Sie, Du, Englisch; kein Preis, kein Termin; Signatur und KI-Hinweis', () => {
	const sie = a.bestaetigungText({ config: CFG, name: 'Max Muster', gesendet_am: '2026-12-14T10:00:00Z', entwurf });
	assert.match(sie.text, /^Guten Tag Max Muster,\n\nvielen Dank für Ihre Rückmeldung zu unserem Angebot vom 14\.12\.2026\. Wir haben Ihre Nachricht erhalten/);
	assert.ok(sie.html.includes(String(CFG.signatur || '').split('\n')[0].replace(/&/g, '&amp;')));
	const du = a.bestaetigungText({ config: { ...CFG, anrede_stil: 'Du' }, name: '', gesendet_am: '2026-12-14T10:00:00Z', entwurf });
	assert.match(du.text, /^Hallo,\n\nvielen Dank für deine Rückmeldung/);
	const en = a.bestaetigungText({ config: { ...CFG, sprache: 'en' }, name: 'John Doe', gesendet_am: 'kaputt', entwurf });
	assert.match(en.text, /^Dear John Doe,\n\nthank you for your reply to our offer\. We have received/);
	const unsicher = a.bestaetigungText({ config: CFG, name: 'x@y.de', gesendet_am: '2026-12-14T10:00:00Z', entwurf });
	assert.match(unsicher.text, /^Guten Tag,/);
	for (const t of [sie.text, du.text, en.text]) assert.doesNotMatch(t, /€|Preis|Termin|price/i);
});
