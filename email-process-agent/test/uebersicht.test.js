'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const u = require('../src/uebersicht');

const JETZT = '2026-10-17T08:00:00.000Z';
const vg = (x) => ({ id: 1, kunde_id: 'k1', vorgangs_id: 'V-2026-0001', status: 'Bereit zur Bearbeitung', betreff: 'Paletten', absender_name: 'Melanie Busch', absender_adresse: 'mb@x.de', updatedAt: '2026-10-15T08:00:00.000Z', extrahierte_daten: '{"Start_Ort":{"wert":"Hagen"},"Gewicht_kg":{"wert":850},"Leer":{"wert":""}}', fehlende_felder: '[]', konflikte: '[]', erste_mail_link: 'https://outlook.office365.com/owa/?ItemID=1', ...x });

test('Zugang: Token, Hash, Link, Ablauf; Kunde nur aus dem Zugang', () => {
	const { token, hash } = u.tokenErzeugen(crypto);
	assert.equal(u.istGueltigesToken(token), true);
	assert.equal(u.istGueltigesToken('kurz'), false);
	assert.equal(u.istGueltigesToken(token + "'"), false);
	assert.equal(hash, u.tokenHash(crypto, token));
	assert.equal(u.link('https://a.b/', token), `https://a.b/webhook/epa-uebersicht?k=${token}`);
	const z = u.zugangZeile({ kunde_id: 'k1', hash, jetzt: JETZT });
	assert.equal(z.ablauf, '2026-11-16T08:00:00.000Z');
	assert.deepEqual(u.zugangPruefen({ zugang: { ...z, id: 3 }, jetzt: JETZT }), { ok: true, kunde_id: 'k1' });
	assert.equal(u.zugangPruefen({ zugang: { ...z, id: 3 }, jetzt: '2026-11-17T00:00:00.000Z' }).status, 410);
	assert.equal(u.zugangPruefen({ zugang: { ...z, id: 3, gesperrt_am: JETZT }, jetzt: JETZT }).status, 403);
	assert.equal(u.zugangPruefen({ zugang: {}, jetzt: JETZT }).status, 404);
	assert.equal(u.zugangPruefen({ zugang: null, jetzt: JETZT }).status, 404);
});

test('Gruppieren: nur eigener Kunde, Endstatus ausgeblendet, älteste zuerst, Anzeigenamen', () => {
	const g = u.gruppieren({
		kunde_id: 'k1',
		jetzt: JETZT,
		felder: [{ feldname: 'Gewicht_kg', anzeigename: 'Gewicht (kg)' }],
		freigaben: [{ kunde_id: 'k1', freigabe_id: 'F-1', status: 'offen', ablauf: '2026-10-19T08:00:00.000Z' }, { kunde_id: 'k2', freigabe_id: 'F-2', status: 'offen' }],
		vorgaenge: [
			vg({}),
			vg({ vorgangs_id: 'V-2026-0002', updatedAt: '2026-10-10T08:00:00.000Z' }),
			vg({ vorgangs_id: 'V-2026-0003', kunde_id: 'k2' }),
			vg({ vorgangs_id: 'V-2026-0004', status: 'Abgeschlossen' }),
			vg({ vorgangs_id: 'V-2026-0005', status: 'Ignoriert' }),
			vg({ vorgangs_id: 'V-2026-0006', status: 'Freigabe ausstehend', freigabe_id_aktuell: 'F-1', fehlende_felder: '[{"feldname":"Telefon","anzeigename":"Telefonnummer"}]' }),
			vg({ vorgangs_id: 'V-2026-0007', status: 'Eskaliert / Manuell', spoofing_hinweis: 'x' }),
		],
	});
	const z = u.zaehlen(g);
	assert.deepEqual(z, { klaerung: 1, freigabe: 1, bereit: 2, kunde: 0, system: 0 });
	const bereit = g.find((x) => x.key === 'bereit').eintraege;
	assert.deepEqual(bereit.map((e) => e.vorgangs_id), ['V-2026-0002', 'V-2026-0001']);
	assert.equal(bereit[0].tage, 7);
	assert.deepEqual(bereit[1].angaben, [['Start Ort', 'Hagen'], ['Gewicht (kg)', 850]]);
	const fg = g.find((x) => x.key === 'freigabe').eintraege[0];
	assert.equal(fg.freigabe_bis, '2026-10-19T08:00:00.000Z');
	assert.deepEqual(fg.fehlend, ['Telefonnummer']);
	assert.match(g.find((x) => x.key === 'klaerung').eintraege[0].hinweis, /gefälscht/);
	const alles = JSON.stringify(g);
	assert.equal(alles.includes('V-2026-0003'), false);
	assert.equal(alles.includes('V-2026-0004'), false);
});

test('Seite und Zusammenfassung: escaped, Link, Zahlen; nur https-Mail-Links', () => {
	const g = u.gruppieren({ kunde_id: 'k1', jetzt: JETZT, felder: [], freigaben: [], vorgaenge: [
		vg({ betreff: '<script>alert(1)</script>', erste_mail_link: 'javascript:alert(1)' }),
		vg({ vorgangs_id: 'V-2026-0009', status: 'Eskaliert / Manuell', betreff: 'Kiel & Co' }),
	] });
	const html = u.seite({ kunde: { kunde_id: 'k1', postfach: 'p@x.de' }, gruppen: g, jetzt: JETZT, zone: 'Europe/Berlin', ablauf: '2026-11-16T08:00:00.000Z' });
	assert.equal(html.includes('<script>'), false);
	assert.match(html, /&lt;script&gt;/);
	assert.equal(html.includes('javascript:'), false);
	assert.match(html, /Klärung nötig \(1\)/);
	assert.match(html, /Kiel &amp; Co/);
	const t = u.zusammenfassung({ gruppen: g, link: 'https://a.b/webhook/epa-uebersicht?k=abc', ablauf: '2026-11-16T08:00:00.000Z', zone: 'Europe/Berlin' });
	assert.match(t, /📋 Tagesübersicht: 2 offene Vorgänge/);
	assert.match(t, /Klärung nötig: <b>1<\/b>/);
	assert.match(t, /• V-2026-0009: Kiel &amp; Co, seit 2 Tagen/);
	assert.match(t, /href="https:\/\/a\.b\/webhook\/epa-uebersicht\?k=abc"/);
	assert.equal(t.includes('Wartet auf Kunde'), false);
	const leer = u.zusammenfassung({ gruppen: u.gruppieren({ kunde_id: 'k1', vorgaenge: [], jetzt: JETZT }), link: 'https://a.b/x', ablauf: JETZT, zone: 'Europe/Berlin' });
	assert.match(leer, /keine offenen Vorgänge/);
	assert.match(leer, /Klärung nötig: <b>0<\/b>/);
});

test('Tagesübersicht ohne Übersichtsseite: kein Link in der Teams-Meldung', () => {
	const g = u.gruppieren({ kunde_id: 'k1', vorgaenge: [], jetzt: '2026-11-10T08:05:00.000Z' });
	const t = u.zusammenfassung({ gruppen: g, link: null, ablauf: null, zone: 'Europe/Berlin' });
	assert.match(t, /Tagesübersicht/);
	assert.doesNotMatch(t, /href|Alle Vorgänge ansehen|Link gültig/);
	assert.equal(u.SEITE_AKTIV, false);
});

test('Tagesbericht: Zahlen aus dem Audit-Log von heute, Karte mit drei Kacheln', () => {
	const TAG = '2026-12-09T23:00:00.000Z';
	const a = (x) => ({ kunde_id: 'k1', createdAt: '2026-12-10T09:00:00.000Z', alt: null, ...x });
	const audit = [
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V1' }),
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V2' }),
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V0', createdAt: '2026-12-09T22:59:00.000Z' }), // gestern
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'X', kunde_id: 'k2' }), // anderer Kunde
		a({ typ: 'ZUORDNUNG', neu: 'V3', vorgangs_id: 'V3' }),
		a({ typ: 'SYSTEM', neu: 'nicht verarbeitet: auto_antwort', vorgangs_id: '' }),
		a({ typ: 'SYSTEM', neu: 'nicht verarbeitet: eigene_mail', vorgangs_id: '' }),
		a({ typ: 'DEDUPE', neu: 'Duplikat übersprungen', vorgangs_id: 'V1' }),
		a({ typ: 'STATUS', alt: 'Bereit zur Bearbeitung', neu: 'Abgeschlossen', vorgangs_id: 'V4' }),
		a({ typ: 'STATUS', alt: 'Bereit zur Bearbeitung', neu: 'Abgeschlossen', vorgangs_id: 'V4' }),
	];
	const g = u.gruppieren({ kunde_id: 'k1', vorgaenge: [vg({ status: 'Warten auf Kunde' }), vg({ status: 'Freigabe ausstehend' })], jetzt: JETZT });
	const z = u.tagesberichtZahlen({ kunde_id: 'k1', audit, gruppen: g, tag_start: TAG });
	assert.deepEqual(z, { eingegangen: 4, neu: 2, antworten: 1, aussortiert: 1, warten: 1, erledigt: 1, offen: { freigabe: 1, bereit: 0, klaerung: 0 }, arten: [], vortag: null, dauer: null });
	const k = u.tagesberichtKarte({ zahlen: z, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin' });
	assert.equal(k.body[0].text, 'Tagesbericht');
	assert.equal(k.body[1].text, 'Donnerstag, 10. Dezember 2026');
	assert.equal(k.body[2].text, '4 Emails heute eingegangen');
	assert.deepEqual(k.body[3].facts, [{ title: 'Neue Anfragen', value: '2' }, { title: 'Kundenantworten', value: '1' }, { title: 'Aussortiert (z. B. Abwesenheitsnotiz)', value: '1' }]);
	assert.deepEqual(k.body[4].columns.map((c) => [c.items[0].text, c.items[1].text, c.items[0].color]), [
		['1', 'Rückfrage freigeben', 'attention'], ['1', 'Warte auf Antwort', 'warning'], ['0', 'Angaben vollständig', 'good'], ['1', 'Erledigt', 'accent'],
	]);
	assert.equal(k.body.length, 5);
	assert.equal(k.actions, undefined);
	assert.doesNotMatch(JSON.stringify(k), /Melanie|mb@x\.de|Paletten/);
	const html = u.tagesbericht({ zahlen: z, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin' });
	assert.match(html, /📊 Tagesbericht/);
	const m = html.match(/<!--EPA_KARTE:([A-Za-z0-9+/=]+)-->/);
	assert.deepEqual(JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')), k);
});

test('Tagesbericht: Vortag, Ø Dauer bis vollständig, Knöpfe in die Kanäle', () => {
	const a = (x) => ({ kunde_id: 'k1', alt: null, ...x });
	const audit = [
		// Vortag (Mi 09.12.): 2 neu, 1 erledigt
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V1', createdAt: '2026-12-09T08:00:00.000Z' }),
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V2', createdAt: '2026-12-09T09:00:00.000Z' }),
		a({ typ: 'STATUS', alt: 'Bereit zur Bearbeitung', neu: 'Abgeschlossen', vorgangs_id: 'V0', createdAt: '2026-12-09T10:00:00.000Z' }),
		// heute: 3 neu; V1 (seit gestern 08:00Z) und V3 (seit heute 08:00Z) werden vollständig
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V3', createdAt: '2026-12-10T08:00:00.000Z' }),
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V4', createdAt: '2026-12-10T09:00:00.000Z' }),
		a({ typ: 'STATUS', neu: 'Neu', vorgangs_id: 'V5', createdAt: '2026-12-10T09:30:00.000Z' }),
		a({ typ: 'STATUS', alt: 'In Prüfung', neu: 'Bereit zur Bearbeitung', vorgangs_id: 'V3', createdAt: '2026-12-10T09:00:00.000Z' }),
		a({ typ: 'STATUS', alt: 'In Prüfung', neu: 'Bereit zur Bearbeitung', vorgangs_id: 'V1', createdAt: '2026-12-10T10:00:00.000Z' }),
	];
	const g = u.gruppieren({ kunde_id: 'k1', vorgaenge: [], jetzt: JETZT });
	const z = u.tagesberichtZahlen({ kunde_id: 'k1', audit, gruppen: g, tag_start: '2026-12-09T23:00:00.000Z', vortag_start: '2026-12-08T23:00:00.000Z', vortag_ende: '2026-12-09T23:00:00.000Z' });
	assert.equal(z.eingegangen, 3);
	assert.deepEqual({ e: z.vortag.eingegangen, r: z.vortag.erledigt }, { e: 2, r: 1 });
	assert.deepEqual(z.dauer, { anzahl: 2, minuten: Math.round((60 + 26 * 60) / 2) });
	const teams = { team_id: '30fdf51a-7712-457a-b4d3-a53a6143faea', kanaele: { rueckfragen: '19:abc@thread.tacv2', anfragen: '19:def@thread.tacv2' } };
	const k = u.tagesberichtKarte({ zahlen: z, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin', teams });
	const s = JSON.stringify(k);
	assert.deepEqual([k.body[3].text, k.body[3].color], ['▲ 1 mehr als am Vortag', 'good']);
	assert.deepEqual(k.body[4].facts.map((f) => f.title), ['Neue Anfragen', 'Kundenantworten']);
	const weniger = u.tagesberichtKarte({ zahlen: { ...z, vortag: { ...z.vortag, eingegangen: 5 } }, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin' });
	assert.deepEqual([weniger.body[3].text, weniger.body[3].color], ['▼ 2 weniger als am Vortag', 'attention']);
	const gleich = u.tagesberichtKarte({ zahlen: { ...z, vortag: { ...z.vortag, eingegangen: 3 } }, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin' });
	assert.deepEqual([gleich.body[3].color, gleich.body[3].isSubtle], [undefined, true]);
	assert.match(s, /Vortag \(Mi\., 9\. Dez\.\): 2 eingegangen · 1 erledigt/);
	assert.match(s, /Ø 13,5 Std\. vom Eingang bis Angaben vollständig \(2 Vorgänge heute\)/);
	assert.deepEqual(k.actions.map((x) => x.title), ['Rückfragen freigeben', 'Vollständige Anfragen']);
	assert.equal(k.actions[0].url, 'https://teams.microsoft.com/l/channel/19%3Aabc%40thread.tacv2/2%20R%C3%BCckfragen?groupId=30fdf51a-7712-457a-b4d3-a53a6143faea');
	// ohne Kanäle keine Knöpfe, ohne Vortag kein Vergleich
	const ohne = u.tagesberichtKarte({ zahlen: { ...z, vortag: null, dauer: null }, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin', teams: { team_id: 'x' } });
	assert.equal(ohne.actions, undefined);
	assert.doesNotMatch(JSON.stringify(ohne), /Vortag|Ø/);
	// Kanalnamen wie src/kanaele.js
	const namen = require('../src/kanaele').KANAELE.map((x) => [x.art, x.name]);
	for (const kn of u.KNOPF_KANAELE) assert.ok(namen.some(([art, name]) => art === kn.art && name === kn.name));
});

test('Tagesbericht: neue Vorgänge nach Vorgangsart (Namen aus der Config)', () => {
	const vorgangsarten = { transport: { name: 'Transport-/Angebotsanfrage' }, bestellung: { name: 'Bestellung' }, termin: { name: 'Termin' }, reklamation: { name: 'Reklamation' } };
	const v = (x) => ({ kunde_id: 'k1', createdAt: '2026-12-10T09:00:00.000Z', ...x });
	const neue = [
		v({ vorgangstyp: 'transport' }), v({ vorgangstyp: 'transport' }), v({ vorgangstyp: 'termin' }),
		v({ vorgangstyp: null, status: 'Ignoriert' }), v({ vorgangstyp: null, status: 'Klassifizierung unklar' }),
		v({ vorgangstyp: 'bestellung', kunde_id: 'k2' }), v({ vorgangstyp: 'bestellung', createdAt: '2026-12-09T22:00:00.000Z' }),
	];
	const z = u.tagesberichtZahlen({ kunde_id: 'k1', audit: [], gruppen: [], tag_start: '2026-12-09T23:00:00.000Z', neue_vorgaenge: neue, vorgangsarten, aktive_typen: ['transport', 'bestellung', 'termin', 'reklamation'] });
	assert.deepEqual(z.arten, [
		{ name: 'Transport-/Angebotsanfrage', anzahl: 2 }, { name: 'Bestellung', anzahl: 0 }, { name: 'Termin', anzahl: 1 }, { name: 'Reklamation', anzahl: 0 },
		{ name: 'Keine Anfrage', anzahl: 1 }, { name: 'Art noch unklar', anzahl: 1 },
	]);
	const k = u.tagesberichtKarte({ zahlen: { ...z, antworten: 3 }, jetzt: '2026-12-10T15:50:00.000Z', zone: 'Europe/Berlin' });
	const facts = k.body.find((b) => b.type === 'FactSet').facts;
	assert.deepEqual(facts.map((f) => `${f.title}=${f.value}`), ['Transport-/Angebotsanfrage=2', 'Bestellung=0', 'Termin=1', 'Reklamation=0', 'Keine Anfrage=1', 'Art noch unklar=1', 'Kundenantworten=3']);
});
