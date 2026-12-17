'use strict';
// Testreihe: Zeilen für hb_vorgaenge (anfrageZeile, angebotZeile), externe Empfänger und Mailtext je Gewerk.
// Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');

const J = Date.parse(h.JETZT);
const mail = (x = {}) => ({ id: 'E1', internetMessageId: '<e1@kunde.example>', conversationId: 'c1', subject: 'Anfrage', from: h.von('Max@Kunde.example', 'Max Kunde'), receivedDateTime: '2026-12-17T08:55:00Z', ...x });

for (const g of h.GEWERKE) {
	const cfg = h.CFG[g];
	// ---------------------------------------------------------------- anfrageZeile: neu bzw. Antwort auf Rückfrage
	for (const vorRunde of [null, 0, 1, 2, 3, 4]) for (const art of ['rueckfrage', 'antwort']) {
		test(`${g}: anfrageZeile ${art}, ${vorRunde === null ? 'neue Anfrage' : `nach Runde ${vorRunde}`}`, () => {
			const vorher = vorRunde === null ? null : { vorgang_id: 'V-alt', nachfass_nr: vorRunde };
			const fehlt = art === 'rueckfrage' ? [h.pflichtVon(g)[2]] : [];
			const z = h.a.anfrageZeile({ cfg, mail: mail(), vorher, e: { art, fehlende_pflicht: fehlt }, entwurf_id: 'ENTWURF-1', jetzt: h.JETZT, vorgang_id: 'V-neu' });
			assert.equal(z.vorgang_id, vorher ? 'V-alt' : 'V-neu');
			assert.equal(z.kunde_id, h.kid(g));
			assert.equal(z.typ, 'anfrage');
			assert.equal(z.status, art);
			assert.equal(z.nachfass_nr, vorher ? vorRunde + 1 : 0);
			assert.equal(z.grund, fehlt.length ? `fehlt: ${fehlt[0]}` : '');
			assert.equal(z.erledigt_am, art === 'antwort' ? h.JETZT : '');
			assert.equal(z.loeschen_ab, new Date(J + 30 * 86400000).toISOString());
			assert.deepEqual(JSON.parse(z.empfaenger), { an: [{ adresse: 'max@kunde.example', name: 'Max Kunde' }], cc: [] });
		});
	}
	// ---------------------------------------------------------------- externe Empfänger
	const eigen = `buero@${h.kid(g)}.example`;
	const FAELLE = [
		['ein Kunde', [['a@kunde.example']], [], ['a@kunde.example'], []],
		['nur eigene Domain', [[eigen]], [], [], []],
		['Kunde + eigene Domain in CC', [['a@kunde.example']], [[eigen]], ['a@kunde.example'], []],
		['doppelt An und CC', [['a@kunde.example']], [['a@kunde.example']], ['a@kunde.example'], []],
		['Großschreibung', [['A@KUNDE.example']], [], ['a@kunde.example'], []],
		['zwei Kunden', [['a@kunde.example'], ['b@planer.example']], [], ['a@kunde.example', 'b@planer.example'], []],
		['Kunde in CC', [], [['c@kunde.example']], [], ['c@kunde.example']],
		['ohne @', [['kaputt']], [], [], []],
		['Subdomain des Kunden', [['a@mail.kunde.example']], [], ['a@mail.kunde.example'], []],
	];
	for (const [name, an, cc, sollAn, sollCc] of FAELLE) test(`${g}: externe Empfänger – ${name}`, () => {
		const r = h.a.externeEmpfaenger({ toRecipients: an.map(([x]) => h.von(x)), ccRecipients: cc.map(([x]) => h.von(x)) }, cfg.postfach);
		assert.deepEqual(r.an.map((x) => x.adresse), sollAn);
		assert.deepEqual(r.cc.map((x) => x.adresse), sollCc);
	});
	// ---------------------------------------------------------------- angebotZeile
	for (const w of h.angebotWoerter(g)) test(`${g}: angebotZeile mit Wort "${w}"`, () => {
		const z = h.a.angebotZeile({ mail: { id: 'S1', conversationId: 'sc', subject: `${w} 2026-117`, sentDateTime: '2026-12-16T10:00:00Z' }, empfaenger: { an: [{ adresse: 'a@kunde.example', name: '' }], cc: [] }, cfg, jetzt: h.JETZT, vorgang_id: 'V-1', wort: w });
		assert.equal(z.kunde_id, h.kid(g));
		assert.equal(z.message_id, 'S1');
		assert.equal(z.gesendet_am, '2026-12-16T10:00:00.000Z');
		assert.equal(z.status, 'offen');
		assert.equal(z.nachfass_nr, 0);
		assert.equal(z.faellig_am, '');
		assert.equal(z.grund, `erkannt: ${w}`);
	});
}

// ---------------------------------------------------------------- Mailtext (HTML → Text, Länge)
for (let n = 5990; n <= 6010; n++) test(`mailText: ${n} Zeichen → ${n > 6000 ? 'gekürzt' : 'vollständig'}`, () => {
	const t = h.a.mailText({ body: { contentType: 'text', content: 'x'.repeat(n) } });
	assert.equal(t, n > 6000 ? `${'x'.repeat(6000)} […]` : 'x'.repeat(n));
});
for (const tag of ['p', 'div', 'li', 'tr']) test(`mailText: </${tag}> → Zeilenumbruch`, () => assert.equal(h.a.mailText({ body: { contentType: 'html', content: `<${tag}>Eins</${tag}><${tag}>Zwei</${tag}>` } }), 'Eins\nZwei'));
for (const br of ['<br>', '<br/>', '<br />', '<BR>']) test(`mailText: ${br} → Zeilenumbruch`, () => assert.equal(h.a.mailText({ body: { contentType: 'html', content: `Eins${br}Zwei` } }), 'Eins\nZwei'));
for (const [e, z] of [['&nbsp;', ' '], ['&amp;', '&'], ['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"']]) test(`mailText: ${e} → "${z}"`, () => assert.equal(h.a.mailText({ body: { contentType: 'html', content: `A${e}B` } }), z === ' ' ? 'A B' : `A${z}B`));
test('mailText: <style> wird entfernt', () => assert.equal(h.a.mailText({ body: { contentType: 'html', content: '<style>p{color:red}</style><p>Hallo</p>' } }), 'Hallo'));
test('mailText: Text-Mail bleibt (Tags werden nicht entfernt)', () => assert.equal(h.a.mailText({ body: { contentType: 'text', content: 'a <b> c' } }), 'a <b> c'));
test('mailText: Windows-Zeilenenden und viele Leerzeilen', () => assert.equal(h.a.mailText({ body: { content: 'A\r\n\r\n\r\n\r\nB' } }), 'A\n\nB'));
test('mailText: uniqueBody, wenn body fehlt', () => assert.equal(h.a.mailText({ uniqueBody: { content: 'nur neu' } }), 'nur neu'));
test('mailText: leer', () => assert.equal(h.a.mailText({}), ''));
