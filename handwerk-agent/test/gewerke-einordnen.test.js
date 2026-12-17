'use strict';
// Testreihe: Mails einordnen (agent.einordnen) für alle sechs Gewerke.
// Angebote in "Gesendete Elemente": jedes Angebotswort × Fundstelle × Schreibweise, Sollwerte je Gewerk.
// Posteingang: automatische Absender, Abwesenheitsnotizen, interne Mails, Ignorieren-Wörter, Antworten auf Rückfragen.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');

let nr = 0;
const neueId = () => `V-${++nr}`;
const gesendet = (g, x) => ({ id: `S${++nr}`, internetMessageId: `<s${nr}@${h.kid(g)}.example>`, conversationId: `sc-${nr}`, subject: 'Unterlagen Musterstraße 5', toRecipients: [h.von('erika@kunde.example', 'Erika Muster')], ccRecipients: [], sentDateTime: '2026-12-17T08:50:00Z', isDraft: false, uniqueBody: { content: 'anbei die Unterlagen wie besprochen.' }, attachments: [{ name: 'Dokument.pdf' }], ...x });
const eingang = (x) => ({ id: `E${++nr}`, internetMessageId: `<e${nr}@kunde.example>`, conversationId: `ec-${nr}`, subject: 'Neues Bad', from: h.von('max@kunde.example', 'Max Kunde'), receivedDateTime: '2026-12-17T08:55:00Z', isDraft: false, body: { contentType: 'text', content: 'Hallo, wir planen ein neues Bad.' }, ...x });
const run = (g, p) => h.a.einordnen({ eingang: [], gesendet: [], vorgaenge: [], cfg: h.CFG[g], jetzt: h.JETZT, neueId, ...p });

const ALLE_WOERTER = [...h.ANGEBOT_ALLE, 'KVA', 'Nachtrag'];
const SCHREIB = { normal: (w) => w, klein: (w) => w.toLowerCase(), gross: (w) => w.toUpperCase() };
const STELLEN = {
	betreff: (w) => ({ subject: `${w} 2026-117` }),
	anhang: (w) => ({ attachments: [{ name: `${w}_2026-117.pdf` }] }),
	text: (w) => ({ uniqueBody: { content: `anbei unser ${w} wie besprochen.` } }),
	'zusammengesetzt hinten': (w) => ({ subject: `${w}snummer 2026-117` }),
	'zusammengesetzt vorne': (w) => ({ subject: `Sonder${w.toLowerCase()} 2026-117` }),
};

// ---------------------------------------------------------------- Angebote erkennen
for (const g of h.GEWERKE) {
	const erlaubt = h.angebotWoerter(g);
	for (const w of ALLE_WOERTER) for (const [sn, sf] of Object.entries(STELLEN)) for (const [kn, kf] of Object.entries(SCHREIB)) {
		const soll = erlaubt.includes(w) && sn !== 'zusammengesetzt vorne';
		test(`${g}: Angebotswort "${w}" im ${sn} (${kn}) → ${soll ? 'Angebot' : 'kein Angebot'}`, () => {
			const r = run(g, { gesendet: [gesendet(g, sf(kf(w)))] });
			assert.equal(r.angebote.length, soll ? 1 : 0);
			if (soll) {
				assert.equal(r.angebote[0].typ, 'angebot');
				assert.equal(r.angebote[0].kunde_id, h.kid(g));
				assert.equal(r.angebote[0].status, 'offen');
				assert.equal(r.angebote[0].grund, `erkannt: ${w}`);
			}
		});
	}
}

// Angebot nur an interne Empfänger, als Entwurf oder schon bekannt: nie erfasst.
for (const g of h.GEWERKE) {
	test(`${g}: Angebot nur an eigene Domain → nicht erfasst`, () => {
		assert.equal(run(g, { gesendet: [gesendet(g, { subject: 'Angebot 1', toRecipients: [h.von(`chef@${h.kid(g)}.example`)] })] }).angebote.length, 0);
	});
	test(`${g}: Angebot als Entwurf → nicht erfasst`, () => {
		assert.equal(run(g, { gesendet: [gesendet(g, { subject: 'Angebot 1', isDraft: true })] }).angebote.length, 0);
	});
	test(`${g}: zwei Angebote im selben Verlauf → nur das erste`, () => {
		const a1 = gesendet(g, { subject: 'Angebot 1', sentDateTime: '2026-12-17T08:00:00Z', conversationId: 'gleich' });
		const a2 = gesendet(g, { subject: 'Angebot 1 korrigiert', sentDateTime: '2026-12-17T08:30:00Z', conversationId: 'gleich' });
		const r = run(g, { gesendet: [a2, a1] });
		assert.equal(r.angebote.length, 1);
		assert.equal(r.angebote[0].betreff, 'Angebot 1');
	});
	test(`${g}: Angebot schon in hb_vorgaenge → nicht doppelt`, () => {
		const m = gesendet(g, { subject: 'Angebot 1' });
		assert.equal(run(g, { gesendet: [m], vorgaenge: [{ id: 1, typ: 'angebot', message_id: m.internetMessageId, conversation_id: m.conversationId }] }).angebote.length, 0);
	});
}

// ---------------------------------------------------------------- Posteingang: übersprungen
const grundVon = (g, m, extra = {}) => {
	const r = run(g, { eingang: [m], ...extra });
	return r.anfragen.length ? 'anfrage' : Object.keys(r.uebersprungen)[0];
};
const DOMAINS = ['kunde.example', 'shop.example', 'portal.example'];
const NOREPLY = ['noreply', 'no-reply', 'no-reply-123', 'do-not-reply', 'donotreply', 'newsletter', 'news', 'notification', 'notifications', 'benachrichtigung', 'infomail', 'info-mail'];
const NDR = ['postmaster', 'mailer-daemon', 'MAILER-DAEMON', 'microsoftexchange329e71ec88ae4615bbc36ab6ce41109e'];
const AUTO = ['Automatische Antwort', 'Automatic reply', 'Auto-Reply', 'Autoreply', 'Abwesenheitsnotiz', 'Abwesenheit bis 3.1.', 'Out of Office', 'Out of the office', 'Réponse automatique', 'Risposta automatica', 'Respuesta automática'];
for (const g of h.GEWERKE) {
	for (const lp of NOREPLY) for (const d of DOMAINS) test(`${g}: Absender ${lp}@${d} → automatisch`, () => assert.equal(grundVon(g, eingang({ from: h.von(`${lp}@${d}`) })), 'automatisch'));
	for (const lp of NDR) test(`${g}: Absender ${lp}@… → automatisch (Unzustellbar)`, () => assert.equal(grundVon(g, eingang({ from: h.von(`${lp}@mail.kunde.example`) })), 'automatisch'));
	for (const s of AUTO) for (const [kn, kf] of Object.entries(SCHREIB)) test(`${g}: Betreff "${s}" (${kn}) → abwesenheit`, () => assert.equal(grundVon(g, eingang({ subject: `${kf(s)}: Neues Bad` })), 'abwesenheit'));
	for (const lp of ['chef', 'buero', 'max.mustermann', 'angebote']) test(`${g}: Absender ${lp}@eigene Domain → intern`, () => assert.equal(grundVon(g, eingang({ from: h.von(`${lp}@${h.kid(g)}.example`) })), 'intern'));
	for (const w of ['Newsletter', 'Abmelden']) for (const ort of ['subject', 'body']) for (const [kn, kf] of Object.entries(SCHREIB)) {
		test(`${g}: Ignorieren-Wort "${w}" im ${ort === 'subject' ? 'Betreff' : 'Text'} (${kn}) → ignorieren`, () => {
			const x = ort === 'subject' ? { subject: `${kf(w)} Dezember` } : { body: { contentType: 'text', content: `Hier ${kf(w)}: Link` } };
			assert.equal(grundVon(g, eingang(x)), 'ignorieren');
		});
	}
	test(`${g}: Mail ohne Absender → ohne_absender`, () => assert.equal(grundVon(g, eingang({ from: null })), 'ohne_absender'));
	test(`${g}: Entwurf im Posteingang → entwurf`, () => assert.equal(grundVon(g, eingang({ isDraft: true })), 'entwurf'));
	test(`${g}: eigener Entwurf (HB-Kennung) → eigener_entwurf`, () => assert.equal(grundVon(g, eingang({ singleValueExtendedProperties: [{ id: h.a.PROP_HB, value: 'V-1' }] })), 'eigener_entwurf'));
	test(`${g}: Antwort im Verlauf eines Angebots → angebot_verlauf`, () => assert.equal(grundVon(g, eingang({ conversationId: 'ang-1' }), { vorgaenge: [{ id: 1, typ: 'angebot', conversation_id: 'ang-1', message_id: '<x>' }] }), 'angebot_verlauf'));
	test(`${g}: schon bearbeitet → schon_bearbeitet`, () => {
		const m = eingang({});
		assert.equal(grundVon(g, m, { vorgaenge: [{ id: 1, typ: 'anfrage', message_id: m.internetMessageId, conversation_id: 'x' }] }), 'schon_bearbeitet');
	});
	for (const d of DOMAINS) for (const lp of ['max', 'erika.muster', 'info', 'bauherr2027']) test(`${g}: normale Anfrage von ${lp}@${d} → anfrage`, () => assert.equal(grundVon(g, eingang({ from: h.von(`${lp}@${d}`) })), 'anfrage'));
	// Antwort auf eine Rückfrage: bis zur dritten Runde weiter bearbeiten.
	for (const status of ['rueckfrage', 'antwort']) for (let n = 0; n <= 4; n++) {
		const soll = status === 'rueckfrage' && n < 3 ? 'anfrage' : 'anfrage_erledigt';
		test(`${g}: Mail im Verlauf einer Anfrage (Status ${status}, Runde ${n}) → ${soll}`, () => {
			const r = grundVon(g, eingang({ conversationId: 'anf-1' }), { vorgaenge: [{ id: 1, typ: 'anfrage', conversation_id: 'anf-1', message_id: '<alt>', status, nachfass_nr: n }] });
			assert.equal(r, soll);
		});
	}
}
