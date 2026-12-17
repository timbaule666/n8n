'use strict';
// Tests: Handwerk-Agent, Config aus Google Sheets (Blätter Regeln und Kunden). Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/config');
const v = require('../src/vorlage');

const TEAM = '00000000-1111-2222-3333-444444444444';
const KANAL = '19:testkanal@thread.tacv2';
const spalte = (zeilen) => zeilen.map((z) => [z]);
const KUNDE = { kunde_id: 'mueller-shk', firmenname: 'Müller SHK GmbH', gewerk: 'SHK', workflow_id: 'AbCdEf1234567890', postfach: 'angebote@mueller-shk.example', teams_team_id: TEAM, teams_kanal_id: KANAL, telegram_chat_id: '123456789' };
const kundenBlatt = (...k) => spalte([...v.KUNDEN, ...k.flatMap((x) => v.kundeZeilen(x))]);

// ================================================================ abschnitte
test('abschnitte: Überschriften, "Art: Inhalt", Kommentare und Leerzeilen', () => {
	const a = c.abschnitte(spalte(['// Kommentar', '', '# SHK', 'Hinweis: Text mit: Doppelpunkt', '# Elektro', 'Angabe: X']));
	assert.equal(a.length, 2);
	assert.equal(a[0].titel, 'SHK');
	assert.equal(a[0].zeile, 3);
	assert.deepEqual(a[0].eintraege, [{ art: 'Hinweis', inhalt: 'Text mit: Doppelpunkt', zeile: 4 }]);
	assert.equal(a[1].eintraege[0].zeile, 6);
});
test('abschnitte: Art in Spalte A und Inhalt in Spalte B geht auch', () => {
	const a = c.abschnitte([['# SHK'], ['Hinweis:', 'Text'], ['Angabe', 'Y | Frage?']]);
	assert.deepEqual(a[0].eintraege.map((e) => [e.art, e.inhalt]), [['Hinweis', 'Text'], ['Angabe', 'Y | Frage?']]);
});
test('abschnitte: Zeile ohne Doppelpunkt → Fehler mit Zeilennummer', () => {
	const a = c.abschnitte(spalte(['# SHK', 'nur Text']));
	assert.deepEqual(a[0].fehler, ['Zeile 2: "Art: Inhalt" erwartet']);
});
test('abschnitte: \\n im Inhalt wird zum Zeilenumbruch, mehrere # gehen', () => {
	const a = c.abschnitte(spalte(['## Kunde: x1', 'Signatur: Grüße\\nTeam']));
	assert.equal(a[0].titel, 'Kunde: x1');
	assert.equal(a[0].eintraege[0].inhalt, 'Grüße\nTeam');
});
test('abschnitte: leeres/kaputtes Blatt', () => {
	assert.deepEqual(c.abschnitte(null), []);
	assert.deepEqual(c.abschnitte([]), []);
	assert.deepEqual(c.abschnitte([[], [''], ['  ']]), []);
});

// ================================================================ regel
test('regel: alle Arten, Groß/klein und Bindestrich egal', () => {
	for (const [art, k] of Object.entries(c.ARTEN)) assert.equal(c.regel({ art: k.toUpperCase(), inhalt: 'Wert', zeile: 1 }).art, art);
	assert.equal(c.regel({ art: 'nachfass satz', inhalt: 'X', zeile: 1 }).art, 'nachfass_satz');
});
test('regel: Pflichtangabe mit und ohne Rückfrage', () => {
	assert.deepEqual(c.regel({ art: 'Pflichtangabe', inhalt: 'Maße | Welche Maße?', zeile: 1 }).wert, { name: 'Maße', frage: 'Welche Maße?' });
	assert.deepEqual(c.regel({ art: 'Angabe', inhalt: 'Fotos', zeile: 1 }).wert, { name: 'Fotos', frage: '' });
});
for (const [e, f] of [
	[{ art: 'Regelchen', inhalt: 'x' }, 'unbekannte Art'],
	[{ art: 'Hinweis', inhalt: '' }, 'ohne Inhalt'],
	[{ art: 'Hinweis', inhalt: 'x'.repeat(501) }, 'zu lang'],
	[{ art: 'Hinweis', inhalt: '<script>' }, 'nicht erlaubt'],
	[{ art: 'Pflichtangabe', inhalt: ' | Frage?' }, 'ohne Namen'],
]) {
	test(`regel: ${JSON.stringify(e)} → ${f}`, () => {
		const r = c.regel({ ...e, zeile: 7 });
		assert.equal(r.ok, false);
		assert.match(r.fehler, new RegExp(`^Zeile 7: .*${f}`));
	});
}

// ================================================================ regelnLesen (mit der Vorlage)
test('Vorlage Regeln: liest sich fehlerfrei, alle sechs Gewerke + Alle', () => {
	const r = c.regelnLesen(spalte(v.REGELN));
	assert.deepEqual(r.fehler, []);
	assert.deepEqual(Object.keys(r.gewerke).sort(), ['alle', 'dachdecker', 'elektro', 'fensterbau', 'metallbau', 'shk', 'trockenbau']);
	for (const g of ['shk', 'elektro', 'dachdecker', 'metallbau', 'fensterbau', 'trockenbau']) {
		assert.ok(r.gewerke[g].regeln.pflichtangabe.length >= 2, g);
		assert.ok(r.gewerke[g].regeln.pflichtangabe.every((p) => p.frage.endsWith('?')), g);
		assert.ok(r.gewerke[g].regeln.nachfass_satz.length >= 1, g);
	}
	assert.equal(r.gewerke.shk.name, 'SHK');
	assert.equal(r.gewerke.alle.name, 'Alle Gewerke');
});
test('Vorlage Regeln: Elektro ohne KVA (Kilovoltampere)', () => {
	const r = c.regelnLesen(spalte(v.REGELN));
	assert.ok(!r.gewerke.elektro.regeln.angebot_erkennen.includes('KVA'));
	assert.ok(r.gewerke.shk.regeln.angebot_erkennen.includes('KVA'));
});
test('regelnLesen: neues Gewerk durch neue Überschrift', () => {
	const r = c.regelnLesen(spalte(['# Maler', 'Pflichtangabe: Fläche | Wie groß?']));
	assert.deepEqual(r.fehler, []);
	assert.equal(r.gewerke.maler.regeln.pflichtangabe[0].name, 'Fläche');
});
test('regelnLesen: gleiche Überschrift zweimal → Regeln werden zusammengeführt', () => {
	const r = c.regelnLesen(spalte(['# SHK', 'Hinweis: A', '# shk', 'Hinweis: B']));
	assert.deepEqual(r.gewerke.shk.regeln.hinweis, ['A', 'B']);
});
test('regelnLesen: Regel vor der ersten Überschrift → Fehler', () => {
	const r = c.regelnLesen(spalte(['Hinweis: zu früh', '# SHK']));
	assert.match(r.fehler[0], /vor der ersten Überschrift/);
});
test('regelnLesen: fehlerhafte Zeilen werden gemeldet, gute übernommen', () => {
	const r = c.regelnLesen(spalte(['# SHK', 'Hinweis: gut', 'Quatsch: x', 'ohne doppelpunkt']));
	assert.deepEqual(r.gewerke.shk.regeln.hinweis, ['gut']);
	assert.equal(r.fehler.length, 2);
	assert.match(r.fehler[0], /Zeile 4/);
	assert.match(r.fehler[1], /Zeile 3/);
});
test('gewerkId: Schreibweisen', () => {
	assert.equal(c.gewerkId('Alle Gewerke'), 'alle');
	assert.equal(c.gewerkId('allgemein'), 'alle');
	assert.equal(c.gewerkId('SHK'), 'shk');
	assert.equal(c.gewerkId('Fensterbau'), 'fensterbau');
	assert.equal(c.gewerkId('Garten- und Landschaftsbau'), 'garten_und_landschaftsbau');
});

// ================================================================ regelnFuer
test('regelnFuer: Alle + Gewerk + eigene, Gewerk ersetzt gleichnamige Angabe', () => {
	const g = c.regelnLesen(spalte(['# Alle Gewerke', 'Pflichtangabe: Adresse | Wo?', 'Hinweis: A', '# SHK', 'Pflichtangabe: Adresse | Wo genau ist die Anlage?', 'Hinweis: B'])).gewerke;
	const r = c.regelnFuer(g, 'shk', { hinweis: ['C'], pflichtangabe: [{ name: 'Zählernummer', frage: '' }] });
	assert.deepEqual(r.hinweis, ['A', 'B', 'C']);
	assert.deepEqual(r.pflichtangabe.map((p) => p.frage), ['Wo genau ist die Anlage?', '']);
});
test('regelnFuer: Doppelte (Groß/klein) nur einmal', () => {
	const g = c.regelnLesen(spalte(['# Alle Gewerke', 'Angebot erkennen: KVA', '# SHK', 'Angebot erkennen: kva'])).gewerke;
	assert.deepEqual(c.regelnFuer(g, 'shk').angebot_erkennen, ['kva']);
});
test('regelnFuer: unbekanntes Gewerk → nur Alle', () => {
	const g = c.regelnLesen(spalte(v.REGELN)).gewerke;
	const r = c.regelnFuer(g, 'maler');
	assert.deepEqual(r.hinweis, g.alle.regeln.hinweis);
	assert.deepEqual(c.regelnFuer(null, 'shk').hinweis, []);
});

// ================================================================ kundenLesen
test('kundenLesen: Testkunde aus der Vorlage, Vorgaben ergänzt', () => {
	const k = c.kundenLesen(kundenBlatt(KUNDE), ['shk']);
	assert.deepEqual(k.fehler, []);
	const m = k.kunden[0];
	assert.deepEqual(m.fehler, []);
	assert.equal(m.kunde_id, 'mueller-shk');
	assert.equal(m.aktiv, true);
	assert.equal(m.workflow_id, 'AbCdEf1234567890');
	assert.equal(m.cfg.gewerk, 'shk');
	assert.equal(m.cfg.firmenname, 'Müller SHK GmbH');
	assert.equal(m.cfg.nachfassen_tage, 3);
	assert.equal(m.cfg.frist_art, 'werktage');
	assert.deepEqual(m.cfg.arbeitstage, [1, 2, 3, 4, 5]);
	assert.equal(m.cfg.anrede, 'Sie');
	assert.equal(m.cfg.wochenbericht, true);
	assert.deepEqual(m.cfg.freie_tage, []);
	assert.equal(m.cfg.bundesland, '');
});
test('kundenLesen: eigene Regeln des Kunden', () => {
	const k = c.kundenLesen(kundenBlatt({ ...KUNDE, eigene_regeln: ['Hinweis: Notdienst nur werktags', 'Pflichtangabe: Zählernummer | Wie lautet die Zählernummer?'] }), ['shk']);
	assert.deepEqual(k.kunden[0].fehler, []);
	assert.deepEqual(k.kunden[0].regeln.hinweis, ['Notdienst nur werktags']);
	assert.equal(k.kunden[0].regeln.pflichtangabe[0].name, 'Zählernummer');
});
test('kundenLesen: zwei Kunden, zweiter pausiert', () => {
	const k = c.kundenLesen(kundenBlatt(KUNDE, { ...KUNDE, kunde_id: 'schmidt-dach', gewerk: 'Dachdecker', aktiv: false, workflow_id: 'ZyXwVu0987654321' }), ['shk', 'dachdecker']);
	assert.deepEqual(k.kunden.map((x) => [x.kunde_id, x.aktiv]), [['mueller-shk', true], ['schmidt-dach', false]]);
	assert.equal(k.kunden[1].cfg.gewerk, 'dachdecker');
});
test('kundenLesen: Werte in anderer Schreibweise', () => {
	const k = c.kundenLesen(kundenBlatt({ ...KUNDE, frist_art: 'kalendertage', bundesland: 'by', freie_tage: '12-24, 12-31', arbeitstage: '1,2,3,4,5,6', arbeitszeit_von: '7:30', arbeitszeit_bis: '16:00 Uhr', anrede: 'du', sprache: 'DE', signatur: 'Viele Grüße\nTeam' }), ['shk']);
	const m = k.kunden[0];
	assert.deepEqual(m.fehler, []);
	assert.equal(m.cfg.frist_art, 'kalendertage');
	assert.equal(m.cfg.bundesland, 'BY');
	assert.deepEqual(m.cfg.freie_tage, ['12-24', '12-31']);
	assert.deepEqual(m.cfg.arbeitstage, [1, 2, 3, 4, 5, 6]);
	assert.equal(m.cfg.arbeitszeit_von, '07:30');
	assert.equal(m.cfg.arbeitszeit_bis, '16:00');
	assert.equal(m.cfg.anrede, 'Du');
	assert.equal(m.cfg.sprache, 'de');
	assert.equal(m.cfg.signatur, 'Viele Grüße\nTeam');
});
for (const [feld, wert, fehler] of [
	['postfach', 'kein-postfach', 'Postfach ungültig'],
	['teams_team_id', 'x', 'Teams Team-ID ungültig'],
	['teams_kanal_id', 'x', 'Teams Kanal-ID ungültig'],
	['telegram_chat_id', 'abc', 'Telegram Chat-ID ungültig'],
	['workflow_id', 'abc', 'Workflow-ID ungültig'],
	['nachfassen_tage', '0', 'Nachfassen nach Tagen ungültig'],
	['nachfassen_tage', '31', 'Nachfassen nach Tagen ungültig'],
	['nachfassen_anzahl', '4', 'Anzahl Nachfass-Entwürfe ungültig'],
	['frist_art', 'Monate', 'Fristart ungültig'],
	['bundesland', 'XX', 'Bundesland ungültig'],
	['freie_tage', '24.12.', 'Freie Tage ungültig'],
	['arbeitstage', '0-5', 'Arbeitstage ungültig'],
	['arbeitstage', '5-1', 'Arbeitstage ungültig'],
	['arbeitszeit_von', '8 Uhr morgens', 'Arbeitszeit von ungültig'],
	['arbeitszeit_bis', '05:00', 'Arbeitszeit von/bis ungültig'],
	['anrede', 'Ihr', 'Anrede ungültig'],
	['sprache', 'fr', 'Sprache ungültig'],
	['gewerk', 'Maler', 'Gewerk ungültig'],
	['gewerk', 'Alle Gewerke', 'Gewerk ungültig'],
	['firmenname', '<b>x</b>', 'Firmenname ungültig'],
	['aktiv', 'vielleicht', 'Aktiv ungültig'],
]) {
	test(`kundenLesen: ${feld} = "${wert}" → ${fehler}, Kunde nicht aktiv`, () => {
		const k = c.kundenLesen(kundenBlatt({ ...KUNDE, [feld]: wert }), ['shk']);
		assert.ok(k.kunden[0].fehler.some((f) => f.includes(fehler)), JSON.stringify(k.kunden[0].fehler));
		assert.equal(k.kunden[0].aktiv, false);
	});
}
for (const feld of ['workflow_id', 'teams_team_id', 'teams_kanal_id', 'telegram_chat_id']) {
	test(`kundenLesen: optionales Feld ${feld} leer → Kunde trotzdem aktiv`, () => {
		const k = c.kundenLesen(kundenBlatt({ ...KUNDE, [feld]: '' }), ['shk']);
		assert.deepEqual(k.kunden[0].fehler, []);
		assert.equal(k.kunden[0].aktiv, true);
		assert.equal(k.kunden[0].cfg[feld], '');
	});
}
for (const feld of ['firmenname', 'gewerk', 'postfach']) {
	test(`kundenLesen: Pflichtfeld ${feld} leer → fehlt`, () => {
		const k = c.kundenLesen(kundenBlatt({ ...KUNDE, [feld]: '' }), ['shk']);
		assert.ok(k.kunden[0].fehler.some((f) => f.endsWith('fehlt')), JSON.stringify(k.kunden[0].fehler));
		assert.equal(k.kunden[0].aktiv, false);
	});
}
test('kundenLesen: Gewerk ohne Liste bekannter Gewerke wird nur normalisiert', () => {
	assert.equal(c.kundenLesen(kundenBlatt({ ...KUNDE, gewerk: 'Maler' })).kunden[0].cfg.gewerk, 'maler');
});
test('kundenLesen: Überschrift ohne "Kunde:" oder mit ungültigem Kürzel', () => {
	assert.match(c.kundenLesen(spalte(['# Müller', 'Firmenname: X'])).fehler[0], /Kunde: <kürzel>/);
	assert.match(c.kundenLesen(spalte(['# Kunde: Müller SHK', 'Firmenname: X'])).fehler[0], /Kunde: <kürzel>/);
});
test('kundenLesen: Kürzel wird klein geschrieben', () => {
	assert.equal(c.kundenLesen(kundenBlatt({ ...KUNDE, kunde_id: 'Mueller-SHK' }), ['shk']).kunden[0].kunde_id, 'mueller-shk');
});
test('kundenLesen: doppelter Kunde → Fehler, erster gilt', () => {
	const k = c.kundenLesen(kundenBlatt(KUNDE, { ...KUNDE, firmenname: 'Zweiter' }), ['shk']);
	assert.equal(k.kunden.length, 1);
	assert.equal(k.kunden[0].cfg.firmenname, 'Müller SHK GmbH');
	assert.match(k.fehler[0], /doppelt/);
});
test('kundenLesen: doppelte Einstellung → Fehler', () => {
	const b = kundenBlatt(KUNDE);
	b.push(['Postfach: zwei@x.example']);
	assert.ok(c.kundenLesen(b, ['shk']).kunden[0].fehler.some((f) => /Postfach doppelt/.test(f)));
});
test('kundenLesen: unbekannte Zeile im Kunden → Fehler "weder Einstellung noch Regel"', () => {
	const b = kundenBlatt(KUNDE);
	b.push(['Lieblingsfarbe: blau']);
	assert.ok(c.kundenLesen(b, ['shk']).kunden[0].fehler.some((f) => /weder Einstellung noch Regel/.test(f)));
});
test('kundenLesen: Einstellung vor der ersten Überschrift → Fehler', () => {
	assert.match(c.kundenLesen(spalte(['Postfach: a@b.example'])).fehler[0], /vor der ersten Überschrift/);
});
test('kundenLesen: andere Bezeichnungen (Name, E-Mail, Telegram)', () => {
	const b = spalte(['# Kunde: k1', 'Name: Firma', 'Gewerk: SHK', 'Workflow: AbCdEf1234567890', 'E-Mail: a@b.example', `Team-ID: ${TEAM}`, `Kanal-ID: ${KANAL}`, 'Telegram: 12345']);
	const k = c.kundenLesen(b, ['shk']);
	assert.deepEqual(k.kunden[0].fehler, []);
	assert.equal(k.kunden[0].cfg.postfach, 'a@b.example');
});

// ================================================================ laden / finden
test('laden: Regeln + Kunden, Kunde bekommt Regeln von Alle + Gewerk + eigene', () => {
	const l = c.laden(spalte(v.REGELN), kundenBlatt({ ...KUNDE, eigene_regeln: ['Hinweis: Eigene Regel'] }));
	assert.deepEqual(l.fehler, []);
	const k = l.kunden[0];
	assert.equal(k.aktiv, true);
	assert.equal(k.cfg.gewerk_name, 'SHK');
	assert.ok(k.regeln.pflichtangabe.some((p) => p.name === 'Adresse der Baustelle'));
	assert.ok(k.regeln.pflichtangabe.some((p) => p.name === 'Art der Anlage'));
	assert.ok(k.regeln.angebot_erkennen.includes('KVA'));
	assert.equal(k.regeln.hinweis[k.regeln.hinweis.length - 1], 'Eigene Regel');
});
test('laden: Gewerk, das im Regel-Blatt fehlt → Kunde ungültig', () => {
	const l = c.laden(spalte(['# Alle Gewerke', 'Hinweis: x', '# SHK', 'Hinweis: y']), kundenBlatt({ ...KUNDE, gewerk: 'Elektro' }));
	assert.ok(l.kunden[0].fehler.includes('Zeile 7: Gewerk ungültig'), JSON.stringify(l.kunden[0].fehler));
});
test('laden: Fehler beider Blätter mit Blattname', () => {
	const l = c.laden(spalte(['# SHK', 'Quatsch: x']), spalte(['# Müller']));
	assert.ok(l.fehler.some((f) => f.startsWith('Regeln: Zeile 2')));
	assert.ok(l.fehler.some((f) => f.startsWith('Kunden: Zeile 1')));
});
test('finden: nach Kürzel und nach Workflow-ID', () => {
	const { kunden } = c.laden(spalte(v.REGELN), kundenBlatt(KUNDE));
	assert.equal(c.finden(kunden, { kunde_id: 'MUELLER-SHK' }).kunde_id, 'mueller-shk');
	assert.equal(c.finden(kunden, { workflow_id: 'AbCdEf1234567890' }).kunde_id, 'mueller-shk');
	assert.equal(c.finden(kunden, { workflow_id: '' }), null);
	assert.equal(c.finden(kunden, { kunde_id: 'x' }), null);
	assert.equal(c.finden(null, { kunde_id: 'x' }), null);
});
test('Vorlage Kunden: Kopfzeilen sind Kommentare, leeres Blatt ohne Fehler', () => {
	const k = c.kundenLesen(spalte(v.KUNDEN));
	assert.deepEqual(k, { kunden: [], fehler: [] });
});
