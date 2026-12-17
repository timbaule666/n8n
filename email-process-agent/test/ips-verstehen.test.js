'use strict';
// IPS Angebotsüberwachung – Angebot verstehen und Wochenbericht: Betrag, "gültig bis", Frist vor Ablauf, große Angebote,
// Satz im Entwurf, Zeilen auf der Teams-Karte, Wochenbericht – als Modul und im Workflow. Nur erfundene Daten.
const test = require('node:test');
const assert = require('node:assert/strict');
const ia = require('../src/ipsAngebot');
const { faelligAm, nachfassText } = require('../src/angebote');
const h = require('./helpers/ips');

const wf = h.workflow();
const G = '2026-12-14T09:00:00.000Z'; // Montag, 10 Uhr Berlin
const CFG = { zeitzone: 'Europe/Berlin', geschaeftszeiten: { von: '08:00', bis: '17:00' } };

// ================================================================ Zahlen lesen
const ZAHLEN = [
	['450', 450], ['1.200', 1200], ['1.200,50', 1200.5], ['1.200,-', 1200], ['1.200,--', 1200], ['1.200,–', 1200], ['12.345.678', 12345678],
	['1,200.50', 1200.5], ['1,200', 1200], ['99,9', 99.9], ['99,99', 99.99], ['0,50', 0.5], ['1.5', 1.5], ['1.25', 1.25], ["1'200", 1200],
	['0', null], ['', null], ['abc', null], ['1.000.000.000', null], ['-5', null],
];
for (const [roh, erwartet] of ZAHLEN) {
	test(`Zahl: "${roh}" → ${erwartet}`, () => {
		assert.equal(ia.zahlLesen(roh), erwartet);
	});
}

// ================================================================ Betrag
const BETRAEGE = [
	['Gesamt: 4.850,00\u00a0€ netto', 4850],
	['Position 1: 200 €, Position 2: 300 €, Summe 500 €', 500],
	['Position 1: 200 €, Position 2: 300 €', 300],
	['EUR 1.200,- pauschal', 1200],
	['12 Euro-Paletten, Preis 890 €', 890],
	['1,200.50 EUR', 1200.5],
	['€ 75', 75],
	['Gesamtpreis netto 2.400 EUR zzgl. MwSt. 456 EUR', 2400],
	['Fracht 900 €, Maut 120 €, Gesamtbetrag: 1.020 €', 1020],
	['Total: EUR 3.500', 3500],
	['Insgesamt 15.000,00 Euro', 15000],
	['<p>Angebot</p><p>Endpreis:&nbsp;1.234,56&nbsp;€</p>', 1234.56],
	['Preis 1.500&euro;', 1500],
	['Pauschal 650 €, Wartezeit je Stunde 45 €', 650],
	['Für 20 EUR-Paletten', null],
	['Keine Zahl im Angebot', null],
	['Lieferung am 12.01.2027, Rampe 3', null],
	['Telefon 0221 123456', null],
];
for (const [t, erwartet] of BETRAEGE) {
	test(`Betrag: "${t.slice(0, 50)}" → ${erwartet}`, () => {
		assert.equal(ia.betragLesen({ inhalt: t }), erwartet);
	});
}
test('Betrag: im Betreff wird auch gefunden', () => {
	assert.equal(ia.betragLesen({ betreff: 'Angebot 2.000 € Transport', inhalt: 'anbei' }), 2000);
});

// ================================================================ Gültig bis
const GUELTIG = [
	['Das Angebot ist gültig bis 31.01.2027.', '2027-01-31'],
	['Gültig bis zum 15.02.2027', '2027-02-15'],
	['Bindefrist: 31.1.', '2027-01-31'],
	['Bindefrist: 20.12.', '2026-12-20'],
	['Angebot gilt bis 15. Januar', '2027-01-15'],
	['gültig bis 3. März 2027', '2027-03-03'],
	['valid until January 31, 2027', '2027-01-31'],
	['This offer is valid until 5 February 2027.', '2027-02-05'],
	['Validity: 28.02.2027', '2027-02-28'],
	['Gültigkeit: 20.12.26', '2026-12-20'],
	['Angebotsfrist 18.12.2026', '2026-12-18'],
	['Gültig für 30 Tage', '2027-01-13'],
	['Bindefrist 4 Wochen', '2027-01-11'],
	['valid for 14 days', '2026-12-28'],
	['Das Angebot gilt 2 Monate.', '2027-02-14'],
	['gültig 30 Kalendertage', '2027-01-13'],
	['<p>Gültig&nbsp;bis 10.01.2027</p>', '2027-01-10'],
	['Expires 31.12.2026', '2026-12-31'],
	['Gültig bis heute, 14.12.2026', '2026-12-14'],
	['gültig ab 01.01.2027', null],
	['Preise gültig seit 01.01.2026', null],
	['valid from January 1, 2027', null],
	['gültig bis 01.01.2020', null],
	['gültig bis 31.12.2028', null],
	['gültig bis 31.02.2027', null],
	['Lieferung bis 31.01.2027', null],
	['Termin am 20.01.2027', null],
	['Kein Datum', null],
	['gültig bis auf Widerruf', null],
	['Gültig für 0 Tage', null],
];
for (const [t, erwartet] of GUELTIG) {
	test(`Gültig bis: "${t.slice(0, 45)}" → ${erwartet}`, () => {
		assert.equal(ia.gueltigBis({ inhalt: t, gesendet_am: G, zone: 'Europe/Berlin' }), erwartet);
	});
}
test('Gültig bis: ohne Jahr, Datum schon vorbei → nächstes Jahr', () => {
	assert.equal(ia.gueltigBis({ inhalt: 'gültig bis 10.12.', gesendet_am: G }), '2027-12-10');
});
test('Gültig bis: ungültiger Versandzeitpunkt → null', () => {
	assert.equal(ia.gueltigBis({ inhalt: 'gültig bis 31.01.2027', gesendet_am: 'kaputt' }), null);
});
test('Gültig bis: zwei Angaben → die erste im Text', () => {
	assert.equal(ia.gueltigBis({ inhalt: 'Gültig bis 20.01.2027. Valid for 60 days.', gesendet_am: G }), '2027-01-20');
});
test('Details: Betrag und Gültigkeit zusammen', () => {
	assert.deepEqual(ia.details({ betreff: 'Angebot', inhalt: 'Gesamt 4.850 € netto, gültig bis 31.01.2027', gesendet_am: G, zone: 'Europe/Berlin' }), { betrag: 4850, gueltig_bis: '2027-01-31' });
});

// ================================================================ Tage für große Angebote
const TAGE = [
	[{}, 6000, 3, 3], [{ grosse_angebote: { ab_betrag: 0, tage: 1 } }, 6000, 3, 3], [{ grosse_angebote: { ab_betrag: 5000, tage: 2 } }, 6000, 3, 2],
	[{ grosse_angebote: { ab_betrag: 5000, tage: 2 } }, 5000, 3, 2], [{ grosse_angebote: { ab_betrag: 5000, tage: 2 } }, 4999.99, 3, 3],
	[{ grosse_angebote: { ab_betrag: 5000, tage: 2 } }, null, 3, 3], [{ grosse_angebote: { ab_betrag: 5000, tage: 5 } }, 9000, 3, 3],
	[{ grosse_angebote: { ab_betrag: 5000, tage: 0 } }, 9000, 3, 3], [{ grosse_angebote: { ab_betrag: 5000, tage: 1.5 } }, 9000, 3, 3], [{ grosse_angebote: { ab_betrag: 100, tage: 1 } }, '250', 7, 1],
];
for (const [cfg, betrag, tage, erwartet] of TAGE) {
	test(`Große Angebote: ${JSON.stringify(cfg.grosse_angebote || 'aus')}, Betrag ${betrag}, ${tage} Tage → ${erwartet}`, () => {
		assert.equal(ia.tageFuer(cfg, betrag, tage), erwartet);
	});
}

// ================================================================ Frist
const FRISTEN = [
	['ohne Gültigkeit', { tage: 3 }, '2026-12-17T09:00:00.000Z', 'normal'],
	['Gültigkeit nach der normalen Frist', { tage: 3, gueltig_bis: '2027-01-31' }, '2026-12-17T09:00:00.000Z', 'normal'],
	['läuft vorher ab → 2 Tage vor Ablauf, 12 Uhr', { tage: 7, gueltig_bis: '2026-12-18' }, '2026-12-16T11:00:00.000Z', 'ablauf'],
	['vor_ablauf_tage 1', { tage: 7, gueltig_bis: '2026-12-18', cfg: { ...CFG, vor_ablauf_tage: 1 } }, '2026-12-17T11:00:00.000Z', 'ablauf'],
	['vor_ablauf_tage 0', { tage: 7, gueltig_bis: '2026-12-18', cfg: { ...CFG, vor_ablauf_tage: 0 } }, '2026-12-18T11:00:00.000Z', 'ablauf'],
	['zu kurz (Ablauf morgen) → normale Frist', { tage: 3, gueltig_bis: '2026-12-15' }, '2026-12-17T09:00:00.000Z', 'normal'],
	['großes Angebot früher', { tage: 3, betrag: 8000, cfg: { ...CFG, grosse_angebote: { ab_betrag: 5000, tage: 1 } } }, '2026-12-15T09:00:00.000Z', 'gross'],
	['großes Angebot, Ablauf noch früher', { tage: 7, betrag: 8000, gueltig_bis: '2026-12-17', cfg: { ...CFG, grosse_angebote: { ab_betrag: 5000, tage: 5 } } }, '2026-12-15T11:00:00.000Z', 'ablauf'],
	['kaputtes Datum → normale Frist', { tage: 3, gueltig_bis: '31.01.2027' }, '2026-12-17T09:00:00.000Z', 'normal'],
	['Datum ohne Zeitzone in cfg → Berlin', { tage: 7, gueltig_bis: '2026-12-18', cfg: {} }, '2026-12-16T11:00:00.000Z', 'ablauf'],
];
for (const [name, p, erwartet, wegen] of FRISTEN) {
	test(`Frist: ${name}`, () => {
		const f = ia.frist({ start: G, cfg: CFG, faelligAm, ...p });
		assert.equal(f.faellig_am, erwartet);
		assert.equal(f.wegen, wegen);
	});
}
for (let tage = 1; tage <= 10; tage++) {
	test(`Frist: nie später als die normale Frist (${tage} Tage, gültig bis 20.12.)`, () => {
		const f = ia.frist({ start: G, tage, cfg: CFG, gueltig_bis: '2026-12-20', faelligAm });
		assert.ok(new Date(f.faellig_am).getTime() <= new Date(faelligAm(G, tage, CFG)).getTime());
	});
}

// ================================================================ Satz im Entwurf
const SAETZE = [
	[{}, 'Unser Angebot ist noch bis zum 31.01.2027 gültig.'],
	[{ anrede_stil: 'Du' }, 'Unser Angebot gilt noch bis zum 31.01.2027.'],
	[{ sprache: 'en' }, 'Our offer is valid until 31 January 2027.'],
	[{ sprache: 'en', anrede_stil: 'Du' }, 'Our offer is valid until 31 January 2027.'],
];
for (const [p, satz] of SAETZE) {
	test(`Gültigkeits-Satz: ${JSON.stringify(p)} → "${satz}"`, () => {
		assert.equal(ia.gueltigSatz({ gueltig_bis: '2027-01-31', jetzt: G, ...p }), satz);
	});
}
for (const [g, jetzt, erwartet] of [['2026-12-14', G, true], ['2026-12-13', G, false], ['', G, false], [null, G, false], ['31.01.2027', G, false]]) {
	test(`Gültigkeits-Satz: gültig bis ${JSON.stringify(g)} → ${erwartet ? 'Satz' : 'kein Satz'}`, () => {
		assert.equal(ia.gueltigSatz({ gueltig_bis: g, jetzt }) !== null, erwartet);
	});
}
const ENTWURF = { sichererName: (n) => String(n || ''), zuHtml: (t) => t };
test('Nachfass-Text: Zusatz steht als eigener Absatz vor dem Schlusssatz', () => {
	const t = nachfassText({ config: { sprache: 'de', anrede_stil: 'Sie' }, name: 'Max', gesendet_am: G, zone: 'Europe/Berlin', nr: 1, entwurf: ENTWURF, zusatz: 'Unser Angebot ist noch bis zum 31.01.2027 gültig.' }).text.split('\n');
	assert.equal(t[4], 'Unser Angebot ist noch bis zum 31.01.2027 gültig.');
	assert.equal(t[6], 'Wir freuen uns auf Ihre Rückmeldung.');
});
test('Nachfass-Text: ohne Zusatz genau wie bisher', () => {
	const a = nachfassText({ config: { sprache: 'de', anrede_stil: 'Sie' }, name: 'Max', gesendet_am: G, zone: 'Europe/Berlin', nr: 1, entwurf: ENTWURF });
	const b = nachfassText({ config: { sprache: 'de', anrede_stil: 'Sie' }, name: 'Max', gesendet_am: G, zone: 'Europe/Berlin', nr: 1, entwurf: ENTWURF, zusatz: '  ' });
	assert.equal(a.text, b.text);
	assert.equal(a.text.split('\n').length, 5);
});

// ================================================================ Zeilen auf der Teams-Karte
const KARTE = [
	[{ betrag: 4850 }, ['Angebotswert: 4.850,00\u00a0€']],
	[{ betrag: 1234.5 }, ['Angebotswert: 1.234,50\u00a0€']],
	[{ betrag: null }, []], [{ betrag: 0 }, []], [{ betrag: '' }, []],
	[{ gueltig_bis: '2027-01-31' }, ['Gültig bis: 31.01.2027']],
	[{ gueltig_bis: '2026-12-21' }, ['Gültig bis: 21.12.2026 – läuft in 7 Tagen ab']],
	[{ gueltig_bis: '2026-12-16' }, ['Gültig bis: 16.12.2026 – läuft in 2 Tagen ab']],
	[{ gueltig_bis: '2026-12-15' }, ['Gültig bis: 15.12.2026 – läuft morgen ab']],
	[{ gueltig_bis: '2026-12-14' }, ['Gültig bis: 14.12.2026 – läuft heute ab']],
	[{ gueltig_bis: '2026-12-10' }, ['Gültig bis: 10.12.2026 – abgelaufen']],
	[{ betrag: 990, gueltig_bis: '2027-01-31' }, ['Angebotswert: 990,00\u00a0€', 'Gültig bis: 31.01.2027']],
	[{}, []],
];
for (const [p, zeilen] of KARTE) {
	test(`Karte: ${JSON.stringify(p)} → ${JSON.stringify(zeilen)}`, () => {
		assert.deepEqual(ia.kartenZeilen({ jetzt: G, zone: 'Europe/Berlin', ...p }), zeilen);
	});
}

// ================================================================ Wochenbericht (Modul)
const MONTAG = '2026-12-14T07:00:00.000Z'; // Montag 8 Uhr Berlin → Vorwoche 07.12.–13.12.
const z = (x) => ({ angebot_id: `A-${Math.random()}`, nachfass_nr: 0, status: 'offen', gesendet_am: '2026-12-08T09:00:00Z', ...x });
const ZEILEN = [
	z({ betrag: 1000 }),
	z({ status: 'beantwortet', erledigt_am: '2026-12-10T09:00:00Z', nachfass_nr: 1, betrag: 2500 }),
	z({ status: 'beantwortet', erledigt_am: '2026-12-09T09:00:00Z' }),
	z({ status: 'nachgefasst', erledigt_am: '2026-12-11T09:00:00Z', nachfass_nr: 1 }),
	z({ status: 'beendet', grund: 'unzustellbar', erledigt_am: '2026-12-08T10:00:00Z' }),
	z({ gesendet_am: '2026-11-20T09:00:00Z', nachfass_nr: 1, gueltig_bis: '2026-12-18', betrag: 500 }),
	z({ gesendet_am: '2026-12-14T06:00:00Z' }),
	z({ status: 'beantwortet', gesendet_am: '2026-11-01T09:00:00Z', erledigt_am: '2026-11-05T09:00:00Z', nachfass_nr: 1 }),
];
const W = ia.wochenbericht({ zeilen: ZEILEN, jetzt: MONTAG, zone: 'Europe/Berlin', kunde_name: 'Testkunde GmbH' });
const ZAHLEN_W = [['verschickt', 5], ['wert_verschickt', 3500], ['beantwortet', 2], ['nach_nachfassen', 1], ['wert_nach_nachfassen', 2500], ['ohne_antwort', 1], ['unzustellbar', 1], ['offen', 3], ['offen_nachgefasst', 1], ['wert_offen', 1500], ['laeuft_ab', 1]];
for (const [k, v] of ZAHLEN_W) {
	test(`Wochenbericht: ${k} = ${v}`, () => {
		assert.equal(W.zahlen[k], v);
	});
}
test('Wochenbericht: Karte mit Titel, Kunde, KW und Zeitraum Montag–Sonntag', () => {
	assert.equal(W.karte.body[0].text, 'Wochenbericht Angebote');
	assert.equal(W.karte.body[1].text, 'Testkunde GmbH · KW 50 · 07.12.–13.12.2026');
});
test('Wochenbericht: Kennzahlen als FactSet', () => {
	const f = Object.fromEntries(W.karte.body[2].facts.map((x) => [x.title, x.value]));
	assert.equal(f['Verschickt'], '5 (3.500,00\u00a0€)');
	assert.equal(f['davon erst nach dem Nachfassen'], '1 (2.500,00\u00a0€)');
	assert.equal(f['Noch offen'], '3 (davon 1 schon nachgefasst)');
	assert.equal(f['Offener Angebotswert'], '1.500,00\u00a0€');
});
test('Wochenbericht: Fazit nennt die Angebote, die erst nach dem Nachfassen beantwortet wurden', () => {
	assert.equal(W.karte.body[3].text, '1 Angebot wurde erst nach dem Nachfassen beantwortet.');
});
test('Wochenbericht: Mehrzahl im Fazit', () => {
	const w = ia.wochenbericht({ zeilen: [ZEILEN[1], { ...ZEILEN[1], angebot_id: 'B' }], jetzt: MONTAG });
	assert.equal(w.karte.body[3].text, '2 Angebote wurden erst nach dem Nachfassen beantwortet.');
});
test('Wochenbericht: keine Angebote → Hinweis, keine Werte', () => {
	const w = ia.wochenbericht({ zeilen: [], jetzt: MONTAG });
	assert.equal(w.karte.body[3].text, 'In dieser Woche gab es keine Angebote.');
	assert.equal(w.zahlen.verschickt, 0);
});
test('Wochenbericht: ohne Nachfass-Erfolg → kein Fazit', () => {
	const w = ia.wochenbericht({ zeilen: [ZEILEN[0]], jetzt: MONTAG });
	assert.equal(w.karte.body.length, 3);
});
test('Wochenbericht: an einem Mittwoch gestartet → trotzdem die letzte volle Woche', () => {
	assert.ok(ia.wochenbericht({ zeilen: [], jetzt: '2026-12-16T15:00:00.000Z' }).karte.body[1].text.endsWith('07.12.–13.12.2026'));
});
test('Wochenbericht: Zeilen ohne angebot_id werden ignoriert', () => {
	assert.equal(ia.wochenbericht({ zeilen: [{}, null, { status: 'offen' }], jetzt: MONTAG }).zahlen.offen, 0);
});
test('Wochenbericht: über den Jahreswechsel (KW 53/1)', () => {
	const t = ia.wochenbericht({ zeilen: [], jetzt: '2027-01-04T07:00:00.000Z' }).karte.body[1].text;
	assert.ok(t.includes('28.12.–03.01.2027'), t);
});
test('Wochenbericht: keine Empfängeradressen oder Betreffe in der Karte', () => {
	const w = ia.wochenbericht({ zeilen: ZEILEN.map((x) => ({ ...x, empfaenger: '{"an":[{"adresse":"max@example.com"}]}', betreff: 'Geheim' })), jetzt: MONTAG });
	const s = JSON.stringify(w.karte);
	assert.ok(!s.includes('@') && !s.includes('Geheim'));
});

// ================================================================ im Workflow
test('Workflow: Auslöser "Wochenbericht" montags 8 Uhr (Zeitzone des Workflows)', () => {
	assert.deepEqual(h.node(wf, 'Wochenbericht').parameters.rule.interval, [{ field: 'cronExpression', expression: '0 8 * * 1' }]);
	assert.deepEqual(wf.connections['Wochenbericht'].main[0].map((x) => x.node), ['Einstellungen']);
});
test('Workflow: Wochenbericht-Kette Lesen → Bauen → Teams', () => {
	assert.deepEqual(wf.connections['Alle Angebote lesen'].main[0].map((x) => x.node), ['Wochenbericht bauen']);
	assert.deepEqual(wf.connections['Wochenbericht bauen'].main[0].map((x) => x.node), ['Teams Wochenbericht senden']);
});
test('Workflow: "Alle Angebote lesen" nur für diesen Kunden, alle Zeilen', () => {
	const n = h.node(wf, 'Alle Angebote lesen');
	assert.equal(n.parameters.filters.conditions[0].keyName, 'kunde_id');
	assert.equal(n.parameters.returnAll, true);
});
test('Workflow: Teams-Wochenbericht mit Teams-Zugang, Fehler halten nicht an', () => {
	const n = h.node(wf, 'Teams Wochenbericht senden');
	assert.equal(n.parameters.nodeCredentialType, 'microsoftTeamsOAuth2Api');
	assert.equal(n.parameters.method, 'POST');
	assert.equal(n.onError, 'continueRegularOutput');
});
test('Einstellungen: Auslöser Wochenbericht → weg "bericht"', async () => {
	const [o] = await h.einstellungen(wf, { daten: { Wochenbericht: {} } });
	assert.equal(o.weg, 'bericht');
});
test('Einstellungen: wochenbericht false → kein Bericht', async () => {
	assert.deepEqual(await h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, wochenbericht: false }, daten: { Wochenbericht: {} } }), []);
});
test('Einstellungen: neue Felder dürfen fehlen (ältere Kopien laufen weiter)', async () => {
	const { wochenbericht, vor_ablauf_tage, grosse_angebote, ...alt } = h.EINSTELLUNGEN;
	const [o] = await h.einstellungen(wf, { werte: alt });
	assert.equal(o.weg, 'zeitplan');
});
for (const [name, aenderung, feld] of [
	['wochenbericht "ja"', { wochenbericht: 'ja' }, 'wochenbericht'], ['vor_ablauf_tage 15', { vor_ablauf_tage: 15 }, 'vor_ablauf_tage'], ['vor_ablauf_tage -1', { vor_ablauf_tage: -1 }, 'vor_ablauf_tage'],
	['vor_ablauf_tage 1.5', { vor_ablauf_tage: 1.5 }, 'vor_ablauf_tage'], ['grosse_angebote null', { grosse_angebote: null }, 'grosse_angebote'], ['grosse_angebote Betrag als Text', { grosse_angebote: { ab_betrag: '5000', tage: 2 } }, 'grosse_angebote'],
	['grosse_angebote ohne Tage', { grosse_angebote: { ab_betrag: 5000 } }, 'grosse_angebote'], ['grosse_angebote 31 Tage', { grosse_angebote: { ab_betrag: 5000, tage: 31 } }, 'grosse_angebote'], ['grosse_angebote negativ', { grosse_angebote: { ab_betrag: -1, tage: 2 } }, 'grosse_angebote'],
]) {
	test(`Einstellungen ungültig: ${name} → Fehler nennt "${feld}"`, async () => {
		await assert.rejects(h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, ...aenderung } }), (e) => e.message.includes(feld));
	});
}
for (const [name, aenderung] of [['vor_ablauf_tage 0', { vor_ablauf_tage: 0 }], ['vor_ablauf_tage 14', { vor_ablauf_tage: 14 }], ['grosse_angebote aktiv', { grosse_angebote: { ab_betrag: 5000, tage: 1 } }], ['grosse_angebote aus ohne Tage', { grosse_angebote: { ab_betrag: 0 } }]]) {
	test(`Einstellungen gültig: ${name}`, async () => {
		const [o] = await h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, ...aenderung } });
		assert.equal(o.weg, 'zeitplan');
	});
}

const MAIL = {
	id: 'G-1', conversationId: 'conv-1', internetMessageId: '<angebot-1@firma.de>', subject: 'Angebot Transport', sentDateTime: G, isDraft: false,
	toRecipients: [{ emailAddress: { address: 'max@example.com', name: 'Max Muster' } }], ccRecipients: [], uniqueBody: { content: 'Unser Angebot: Gesamt 4.850 € netto. Gültig bis 16.12.2026.' },
};
const pruefDaten = (mail = MAIL, werte) => ({ Einstellungen: h.einst(G, werte), 'Gesendete Mail laden': mail, 'Anhänge auflisten': { value: [] } });
test('Angebot prüfen: Betrag und Gültigkeit werden gemerkt', async () => {
	const [o] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten());
	assert.equal(o.betrag, 4850);
	assert.equal(o.gueltig_bis, '2026-12-16');
});
test('Angebot prüfen: Gültigkeit vor der normalen Frist → Frist vor Ablauf', async () => {
	const [o] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten({ ...MAIL, uniqueBody: { content: 'Angebot 900 € netto, gültig bis 18.12.2026' } }));
	assert.equal(o.faellig_am, '2026-12-16T11:00:00.000Z');
});
test('Angebot prüfen: Angebotswort ohne Betrag und ohne Anhang → kein Angebot, nichts gemerkt', async () => {
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten({ ...MAIL, uniqueBody: { content: 'Anbei unser Angebot.' } })), []);
});
test('Angebot prüfen: Angebots-Anhang ohne Betrag → betrag null, gueltig_bis leer, normale Frist', async () => {
	const d = { ...pruefDaten({ ...MAIL, uniqueBody: { content: 'Anbei.' } }), 'Anhänge auflisten': { value: [{ name: 'Angebot_7.pdf' }] } };
	const [o] = await h.code(wf, 'Angebot prüfen', [{}], d);
	assert.equal(o.betrag, null);
	assert.equal(o.gueltig_bis, '');
	assert.equal(o.faellig_am, faelligAm(G, 3, h.cfg()));
});
test('Angebot prüfen: großes Angebot wird früher fällig', async () => {
	const [o] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten({ ...MAIL, uniqueBody: { content: 'Angebot gesamt 8.000 € netto' } }, { ...h.EINSTELLUNGEN, grosse_angebote: { ab_betrag: 5000, tage: 1 } }));
	assert.equal(o.faellig_am, '2026-12-15T09:00:00.000Z');
});
test('Nachfass-Text bauen: gültiges Angebot → Satz zur Gültigkeit im Entwurf', async () => {
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], { Einstellungen: h.einst(G), 'Angebot lesen': h.zeile({ gueltig_bis: '2027-01-31' }), Entscheiden: { nr: 1 } });
	assert.ok(o.html.includes('Unser Angebot ist noch bis zum 31.01.2027 gültig.'));
});
test('Nachfass-Text bauen: abgelaufen oder ohne Gültigkeit → kein Satz', async () => {
	for (const g of ['2026-12-01', '', undefined]) {
		const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], { Einstellungen: h.einst(G), 'Angebot lesen': h.zeile({ gueltig_bis: g }), Entscheiden: { nr: 1 } });
		assert.ok(!o.html.includes('gültig.'), String(g));
	}
});
test('Meldung bauen: Angebotswert und Gültigkeit unter den Empfängern', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{}], { Einstellungen: h.einst('2026-12-17T09:00:00.000Z'), 'Angebot lesen': h.zeile({ betrag: 4850, gueltig_bis: '2026-12-19' }) });
	const t = JSON.parse(o.payload.attachments[0].content).body.map((b) => b.text);
	assert.equal(t[2].startsWith('Empfänger:'), true);
	assert.equal(t[3], 'Angebotswert: 4.850,00\u00a0€');
	assert.equal(t[4], 'Gültig bis: 19.12.2026 – läuft in 2 Tagen ab');
	assert.ok(t[5].startsWith('Der Follow Up Entwurf'));
});
test('Meldung bauen: ohne Betrag/Gültigkeit → Karte wie bisher', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{}], { Einstellungen: h.einst('2026-12-17T09:00:00.000Z'), 'Angebot lesen': h.zeile() });
	// 4 Zeilen wie bisher, dazu Überschrift und Knöpfe Gewonnen/Verloren
	assert.equal(JSON.parse(o.payload.attachments[0].content).body.length, 6);
});
test('Fortschreiben: großes Angebot, zweite Runde → kürzere Frist', async () => {
	const werte = { ...h.EINSTELLUNGEN, anzahl: 2, grosse_angebote: { ab_betrag: 5000, tage: 1 } };
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], { Einstellungen: h.einst('2026-12-17T09:00:00.000Z', werte), 'Angebot lesen': h.zeile({ betrag: 9000 }), 'Meldung bauen': { entwurf_id: 'E' } });
	assert.equal(o.status, 'offen');
	assert.equal(o.faellig_am, '2026-12-18T09:00:00.000Z');
});
test('Entscheiden: selbst nachgefasst bei großem Angebot → kürzere neue Frist', async () => {
	const m = { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: '2026-12-17T08:00:00.000Z', toRecipients: [{ emailAddress: { address: 'max@example.com' } }] };
	const werte = { ...h.EINSTELLUNGEN, grosse_angebote: { ab_betrag: 5000, tage: 1 } };
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], { Einstellungen: h.einst('2026-12-17T10:00:00.000Z', werte), 'Angebot lesen': h.zeile({ betrag: 9000 }), 'Verlauf lesen': h.graphAntwort([m]) });
	assert.equal(o.aenderung.faellig_am, '2026-12-18T08:00:00.000Z');
});
test('Wochenbericht bauen: Teams-Nachricht mit Karte in den Kanal aus den Einstellungen', async () => {
	const zeilen = ZEILEN.map((x, i) => ({ id: i + 1, ...x }));
	const [o] = await h.code(wf, 'Wochenbericht bauen', zeilen, { Einstellungen: h.einst(MONTAG) });
	assert.equal(o.team_id, h.EINSTELLUNGEN.teams.team_id);
	assert.equal(o.channel_id, h.EINSTELLUNGEN.teams.channel_id);
	const k = JSON.parse(o.payload.attachments[0].content);
	assert.equal(k.body[0].text, 'Wochenbericht Angebote');
	assert.ok(k.body[1].text.startsWith('Testkunde GmbH · KW 50'));
	assert.equal(o.zahlen.verschickt, 5);
});
test('Wochenbericht bauen: leere Tabelle (leerer Eintrag) → Bericht "keine Angebote"', async () => {
	const [o] = await h.code(wf, 'Wochenbericht bauen', [{}], { Einstellungen: h.einst(MONTAG) });
	assert.ok(JSON.parse(o.payload.attachments[0].content).body.some((b) => b.text === 'In dieser Woche gab es keine Angebote.'));
});
