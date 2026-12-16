'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validiereConfig } = require('../src/configValidator');

function allgemein(overrides = {}) {
	return {
		kunde_id: 'beispiel-transport',
		aktiv: true,
		postfach: 'Anfragen@Beispiel.de',
		anrede_stil: 'Sie',
		sprache: 'de',
		signatur: 'Mit freundlichen Grüßen',
		ki_hinweistext: 'KI-gestützt erstellt und geprüft.',
		frist_stunden: '48',
		frist_nur_geschaeftszeit: true,
		max_runden: 3,
		erinnerung_intervall_stunden: '24',
		anzahl_erinnerungen: 2,
		zeitzone: 'Europe/Berlin',
		geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' },
		feiertage_region: 'NW',
		zusaetzliche_feiertage: [],
		benachrichtigung: { kanal: 'teams', team_id: 't', channel_id: 'c' },
		freigeber: ['Dispo@Beispiel.de'],
		vertreter: [],
		zustaendigkeit: {},
		absender_allowlist: [],
		absender_blocklist: [],
		konfidenz_schwelle: '0.75',
		zuordnung_schwellen: { eindeutig: 80, abstand: 50, neu: 40 },
		llm_profil: {
			klassifizierung: { modell: 'gpt-4o-mini', temperatur: 0, timeout_ms: 30000, max_tokens: 300 },
			extraktion: { modell: 'gpt-4o-mini', temperatur: 0, timeout_ms: 60000, max_tokens: 2000 },
			entwurf: { modell: 'gpt-4o-mini', temperatur: 0.2, timeout_ms: 45000, max_tokens: 800 },
		},
		prompt_versionen: { klassifizierung: 'v1' },
		archivordner: 'EPA-Archiv',
		aufbewahrung_tage: 365,
		anhang_limits: {},
		leerantwort_fristverlaengerung_stunden: '24',
		freigabe_erinnerung_stunden: '4',
		freigabe_ablauf_stunden: '48',
		...overrides,
	};
}

function feld(overrides = {}) {
	return {
		vorgangstyp: 'transport',
		feldname: 'Start_PLZ',
		anzeigename: 'PLZ Abholort',
		typ: 'plz',
		pflicht: true,
		validierungsregel: { regex: '^\\d{5}$' },
		resolution_textbaustein: 'Bitte nennen Sie uns die Postleitzahl des Abholorts.',
		extraktions_hinweis: '',
		platzhalter_muster: [],
		reihenfolge: 10,
		...overrides,
	};
}

const fehlerText = (r) => r.fehler.join('\n');

test('gültige Config wird normalisiert', () => {
	const r = validiereConfig(allgemein(), [
		feld({ feldname: 'Gewicht_kg', typ: 'zahl', validierungsregel: { min: 1, max: 40000 }, reihenfolge: 60 }),
		feld(),
		feld({ feldname: 'Ladungsart', typ: 'enum', pflicht: false, validierungsregel: { werte: ['Palette', 'Paket'] }, reihenfolge: 80 }),
	]);
	assert.equal(r.gueltig, true, fehlerText(r));
	assert.equal(r.config.postfach, 'anfragen@beispiel.de');
	assert.deepEqual(r.config.freigeber, ['dispo@beispiel.de']);
	assert.equal(r.config.frist_stunden, 48);
	assert.equal(r.config.konfidenz_schwelle, 0.75);
	assert.deepEqual(r.config.vorgangstypen.transport.map((f) => f.feldname), ['Start_PLZ', 'Gewicht_kg', 'Ladungsart']);
});

test('JSON-Spalten als Text werden akzeptiert (z. B. aus CSV)', () => {
	const r = validiereConfig(allgemein({ geschaeftszeiten: '{"tage":[1,2,3,4,5],"von":"08:00","bis":"17:00"}', freigeber: '["a@b.de"]' }), [feld({ validierungsregel: '{"regex":"^\\\\d{5}$"}', pflicht: 'ja' })]);
	assert.equal(r.gueltig, true, fehlerText(r));
	assert.equal(r.config.vorgangstypen.transport[0].validierungsregel.regex, '^\\d{5}$');
});

test('fehlender Textbaustein ist ein Konfigurationsfehler', () => {
	const r = validiereConfig(allgemein(), [feld({ resolution_textbaustein: '  ' })]);
	assert.equal(r.gueltig, false);
	assert.match(fehlerText(r), /resolution_textbaustein: fehlt/);
	assert.equal(r.config, null);
});

test('keine Pflichtfelder bzw. kein Pflichtfeld je Vorgangstyp', () => {
	assert.match(fehlerText(validiereConfig(allgemein(), [])), /keine aktiven Felder/);
	assert.match(fehlerText(validiereConfig(allgemein(), [feld({ pflicht: false })])), /kein Pflichtfeld definiert/);
});

test('Validierungsregeln je Typ', () => {
	const faelle = [
		[feld({ validierungsregel: { regex: '([' } }), /ungültiger regulärer Ausdruck/],
		[feld({ typ: 'zahl', validierungsregel: { min: 10, max: 1 } }), /min ist größer als max/],
		[feld({ typ: 'zahl', validierungsregel: { minimum: 1 } }), /Schlüssel "minimum" ist für Typ "zahl" nicht erlaubt/],
		[feld({ validierungsregel: { person: 'ja' } }), /person: muss true\/false sein/],
		[feld({ typ: 'zahl', validierungsregel: { person: true } }), /Schlüssel "person" ist für Typ "zahl" nicht erlaubt/],
		[feld({ typ: 'enum', validierungsregel: {} }), /braucht eine Liste erlaubter Werte/],
		[feld({ typ: 'enum', validierungsregel: { werte: ['ok', ''] } }), /braucht eine Liste erlaubter Werte/],
		[feld({ typ: 'farbe' }), /typ: "farbe" ist unbekannt/],
		[feld({ validierungsregel: '{kaputt' }), /kein gültiges JSON/],
		[feld({ feldname: '1abc' }), /feldname: ungültig/],
		[feld({ pflicht: 'vielleicht' }), /pflicht: muss ja\/nein sein/],
	];
	for (const [f, muster] of faelle) assert.match(fehlerText(validiereConfig(allgemein(), [f])), muster);
});

test('doppelte Felder werden erkannt', () => {
	assert.match(fehlerText(validiereConfig(allgemein(), [feld(), feld()])), /doppelt/);
});

test('allgemeine Felder werden geprüft', () => {
	const faelle = [
		[{ anrede_stil: 'Ihr' }, /anrede_stil/],
		[{ ki_hinweistext: '' }, /ki_hinweistext: fehlt/],
		[{ signatur: undefined }, /signatur: fehlt/],
		[{ postfach: 'kein-postfach' }, /postfach/],
		[{ max_runden: 0 }, /max_runden/],
		[{ max_runden: 2.5 }, /max_runden/],
		[{ frist_stunden: 'abc' }, /frist_stunden/],
		[{ freigeber: [] }, /freigeber: mindestens eine Adresse/],
		[{ freigeber: ['keine-mail'] }, /keine gültige E-Mail/],
		[{ geschaeftszeiten: { tage: [1], von: '18:00', bis: '08:00' } }, /"bis" muss nach "von"/],
		[{ geschaeftszeiten: { tage: [8], von: '08:00', bis: '17:00' } }, /geschaeftszeiten.tage/],
		[{ feiertage_region: 'NRW' }, /Bundesland-Kürzel/],
		[{ benachrichtigung: { kanal: 'slack' } }, /"teams" \(Kunden\) oder "telegram_test"/],
		[{ benachrichtigung: { kanal: 'telegram' } }, /"teams" \(Kunden\) oder "telegram_test"/],
		[{ benachrichtigung: { kanal: 'telegram_test', chat_id: '<CHAT_ID>' } }, /chat_id: Telegram-Chat-ID/],
		[{ benachrichtigung: { kanal: 'telegram_test', chat_id: 'abc' } }, /chat_id: Telegram-Chat-ID/],
		[{ benachrichtigung: { kanal: 'telegram_test', chat_id: '12345' } }, /telegram_workflow_id: ID des Workflows/],
		[{ benachrichtigung: { kanal: 'telegram_test', chat_id: '12345', freigeber_chat_ids: { 'x': '1' } } }, /"x" ist keine E-Mail/],
		[{ benachrichtigung: { kanal: 'telegram_test', chat_id: '12345', freigeber_chat_ids: { 'a@b.de': 'nein' } } }, /Chat-ID für "a@b.de" ist ungültig/],
		[{ benachrichtigung: { kanal: 'teams', team_id: 't' } }, /channel_id: fehlt/],
		[{ konfidenz_schwelle: 1.5 }, /konfidenz_schwelle/],
		[{ llm_profil: { klassifizierung: { modell: 'x', temperatur: 2, timeout_ms: 1000, max_tokens: 10 } } }, /temperatur[\s\S]*max_tokens[\s\S]*extraktion: fehlt/],
		[{ freigabe_erinnerung_stunden: 48, freigabe_ablauf_stunden: 24 }, /kleiner als freigabe_ablauf_stunden/],
		[{ zusaetzliche_feiertage: ['24.12.2026'] }, /zusaetzliche_feiertage/],
		[{ aktiv: false }, /deaktiviert/],
		[{ sprache: 'deutsch' }, /sprache/],
	];
	for (const [o, muster] of faelle) assert.match(fehlerText(validiereConfig(allgemein(o), [feld()])), muster, JSON.stringify(o));
});

test('ungültige Zeitzone über Prüffunktion', () => {
	const r = validiereConfig(allgemein({ zeitzone: 'Mars/Olympus' }), [feld()], { zeitzoneGueltig: (z) => z === 'Europe/Berlin' });
	assert.match(fehlerText(r), /zeitzone/);
});

test('fehlende Zeile', () => {
	assert.deepEqual(validiereConfig(null, []), { gueltig: false, fehler: ['config_allgemein: keine Zeile gefunden'], config: null });
});

test('Platzhalter aus der Vorlage gelten nicht als E-Mail-Adresse', () => {
	const r = validiereConfig(allgemein({ postfach: '<anfragen-test@ihre-domain.de>', freigeber: ['<freigeber@ihre-domain.de>'] }), [feld()]);
	assert.match(fehlerText(r), /postfach/);
	assert.match(fehlerText(r), /freigeber/);
});

test('Testkanal telegram_test: Chat-ID und Zuordnung je Freigeber werden normalisiert', () => {
	const r = validiereConfig(allgemein({ benachrichtigung: { kanal: 'telegram_test', chat_id: ' 123456789 ', telegram_workflow_id: 'AbCdEf123456', freigeber_chat_ids: { 'Chef@Firma.de': -100200300 } } }), [feld()]);
	assert.equal(r.gueltig, true, fehlerText(r));
	assert.deepEqual(r.config.benachrichtigung, { kanal: 'telegram_test', chat_id: '123456789', telegram_workflow_id: 'AbCdEf123456', freigeber_chat_ids: { 'chef@firma.de': '-100200300' } });
});

test('uebersetzungen: optional, vollständig je Sprache', () => {
	const b = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'config', 'datatables', 'beispiel-transport.json'), 'utf8'));
	const basis = { ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]' };
	const pf = b.epa_config_pflichtfelder;
	assert.equal(validiereConfig({ ...basis, uebersetzungen: '' }, pf).gueltig, true);
	assert.deepEqual(validiereConfig({ ...basis, uebersetzungen: undefined }, pf).config.uebersetzungen, {});
	const en = JSON.parse(basis.uebersetzungen).en;
	const ohneTel = { ...en, textbausteine: { ...en.textbausteine } };
	delete ohneTel.textbausteine.Telefon;
	const f = (u) => validiereConfig({ ...basis, uebersetzungen: JSON.stringify(u) }, pf).fehler.join('|');
	assert.match(f({ en: ohneTel }), /uebersetzungen\.en\.textbausteine\.Telefon: fehlt/);
	assert.match(f({ en: { ...en, textbausteine: { ...en.textbausteine, Foo: 'x' } } }), /textbausteine\.Foo: Feld ist unbekannt/);
	assert.match(f({ en: { ...en, signatur: '' } }), /uebersetzungen\.en\.signatur/);
	assert.match(f({ de: en }), /bereits die Hauptsprache/);
	assert.match(f({ english: en }), /ISO-Code/);
	assert.match(f([1]), /muss ein Objekt/);
});

test('Vorgangsarten: Beispiel mit Angebotsanfrage, Bestellung, Terminanfrage und Reklamation', () => {
	const b = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'config', 'datatables', 'beispiel-transport.json'), 'utf8'));
	const r = validiereConfig({ ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]' }, b.epa_config_pflichtfelder);
	assert.deepEqual(r.fehler, []);
	assert.deepEqual(Object.keys(r.config.vorgangstypen).sort(), ['bestellung', 'reklamation', 'termin', 'transport']);
	assert.equal(r.config.vorgangsarten.reklamation.name, 'Reklamation');
	assert.equal(r.config.vorgangsarten.bestellung.name, 'Bestellung');
	assert.match(r.config.vorgangsarten.termin.beschreibung, /Termin/);
	// ohne Angabe: Schlüssel als Name; unbekannte Vorgangsart und zu lange Texte werden gemeldet
	const ohne = validiereConfig({ ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]', vorgangsarten: '' }, b.epa_config_pflichtfelder);
	assert.equal(ohne.config.vorgangsarten.termin.name, 'Termin');
	const falsch = validiereConfig({ ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]', vorgangsarten: JSON.stringify({ gutschrift: { name: 'Gutschrift' }, termin: { beschreibung: 'x'.repeat(301) } }) }, b.epa_config_pflichtfelder);
	assert.match(falsch.fehler.join('\n'), /vorgangsarten\.gutschrift: Vorgangsart hat keine Pflichtfelder/);
	assert.match(falsch.fehler.join('\n'), /vorgangsarten\.termin\.beschreibung: zu lang/);
});

test('kalender: optional, Felder müssen zur Vorgangsart passen', () => {
	const b = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'config', 'datatables', 'beispiel-transport.json'), 'utf8'));
	const basis = { ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]' };
	assert.equal(validiereConfig({ ...basis, kalender: '' }, b.epa_config_pflichtfelder).config.kalender, null);
	const ok = validiereConfig({ ...basis, kalender: JSON.stringify({ aktiv: true, vorgangstyp: 'termin', datum_feld: 'Wunschtermin', uhrzeit_feld: 'Uhrzeit', titel_feld: 'Terminanlass', ort_feld: 'Terminort' }) }, b.epa_config_pflichtfelder);
	assert.equal(ok.gueltig, true, ok.fehler.join('\n'));
	assert.equal(ok.config.kalender.dauer_minuten, 60);
	assert.equal(ok.config.kalender.gueltig_stunden, 72);
	const falsch = validiereConfig({ ...basis, kalender: JSON.stringify({ aktiv: true, vorgangstyp: 'termin', datum_feld: 'Uhrzeit', ort_feld: 'Gibtsnicht', dauer_minuten: 5 }) }, b.epa_config_pflichtfelder);
	assert.equal(falsch.gueltig, false);
	assert.match(falsch.fehler.join('\n'), /Typ "datum"/);
	assert.match(falsch.fehler.join('\n'), /ort_feld/);
	assert.match(falsch.fehler.join('\n'), /dauer_minuten/);
	const typ = validiereConfig({ ...basis, kalender: JSON.stringify({ aktiv: true, vorgangstyp: 'gutschrift', datum_feld: 'x' }) }, b.epa_config_pflichtfelder);
	assert.match(typ.fehler.join('\n'), /keine Pflichtfelder/);
	assert.equal(validiereConfig({ ...basis, kalender: JSON.stringify({ aktiv: false }) }, b.epa_config_pflichtfelder).config.kalender, null);
});

test('angebote: optional, Standardwerte, Grenzen, unabhängig vom Bereich Angebot', () => {
	const b = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'config', 'datatables', 'beispiel-transport.json'), 'utf8'));
	const basis = { ...b.epa_config_allgemein[0], postfach: 'a@b.de', freigeber: '["c@b.de"]' };
	const v = (angebote, extra = {}) => validiereConfig({ ...basis, angebote, ...extra }, b.epa_config_pflichtfelder);
	assert.equal(v('').config.angebote, null);
	assert.equal(v(JSON.stringify({ aktiv: false })).config.angebote, null);
	const ok = v(JSON.stringify({ aktiv: true }));
	assert.equal(ok.gueltig, true, ok.fehler.join('\n'));
	assert.deepEqual(ok.config.angebote, { aktiv: true, tage: 3, anzahl: 1 });
	assert.deepEqual(v(JSON.stringify({ aktiv: true, tage: '5', anzahl: 2 })).config.angebote, { aktiv: true, tage: 5, anzahl: 2 });
	const falsch = v(JSON.stringify({ aktiv: true, tage: 0, anzahl: 9 }));
	assert.equal(falsch.gueltig, false);
	assert.match(falsch.fehler.join('\n'), /angebote\.tage/);
	assert.match(falsch.fehler.join('\n'), /angebote\.anzahl/);
	assert.match(v('{kaputt').fehler.join('\n'), /angebote: kein gültiges JSON/);
	// Eigener Ablauf: bleibt an, auch wenn der Bereich Angebot (Vorgangsart transport) ausgeschaltet ist
	const ohneBereich = v(JSON.stringify({ aktiv: true }), { bereich_angebot: false });
	assert.deepEqual(ohneBereich.config.angebote, { aktiv: true, tage: 3, anzahl: 1 });
});

test('PLZ-Regel laender: erlaubte Länder, nicht zusammen mit regex', () => {
	const f = (regel) => validiereConfig(allgemein(), [feld({ feldname: 'Start_PLZ', typ: 'plz', validierungsregel: JSON.stringify(regel) })]);
	assert.equal(f({ laender: ['DE'] }).gueltig, true, f({ laender: ['DE'] }).fehler.join('\n'));
	assert.equal(f({ laender: ['DE', 'AT', 'CH'] }).gueltig, true);
	assert.match(fehlerText(f({ laender: ['XX'] })), /laender/);
	assert.match(fehlerText(f({ laender: [] })), /laender/);
	assert.match(fehlerText(f({ laender: ['DE'], regex: '^\\d{5}$' })), /schliessen sich aus/);
});

test('kanaele: gültige Kanal-IDs übernehmen, Unsinn ignorieren (nie ein Stopp)', () => {
	const ok = validiereConfig(allgemein({ kanaele: JSON.stringify({ anfragen: '19:a@thread.tacv2', rueckfragen: '19:r@thread.tacv2', ansehen: 'kaputt', unbekannt: '19:u@thread.tacv2' }) }), [feld()]);
	assert.equal(ok.gueltig, true);
	assert.deepEqual(ok.config.kanaele, { anfragen: '19:a@thread.tacv2', rueckfragen: '19:r@thread.tacv2' });
	const leer = validiereConfig(allgemein({ kanaele: "{kaputt" }), [feld()]);
	assert.equal(leer.gueltig, true);
	assert.deepEqual(leer.config.kanaele, {});
});

// ---------------------------------------------------------------- Gebuchte Bereiche (Ja/Nein-Schalter)
const vier = () => [
	feld(),
	feld({ vorgangstyp: 'bestellung', feldname: 'Menge', typ: 'zahl', validierungsregel: { min: 1 } }),
	feld({ vorgangstyp: 'termin', feldname: 'Wunschtermin', typ: 'datum', validierungsregel: {} }),
	feld({ vorgangstyp: 'reklamation', feldname: 'Grund', typ: 'text', validierungsregel: {} }),
];
const schalter = (angebot, bestellung, termin, reklamation) => ({ bereich_angebot: angebot, bereich_bestellung: bestellung, bereich_termin: termin, bereich_reklamation: reklamation });
const KAL = { aktiv: true, vorgangstyp: 'termin', datum_feld: 'Wunschtermin' };

test('Bereiche: ohne Schalter-Spalten (ältere Config) ist alles eingeschaltet', () => {
	const r = validiereConfig(allgemein({ kalender: KAL }), vier());
	assert.equal(r.gueltig, true, fehlerText(r));
	assert.deepEqual(r.config.aktive_vorgangstypen.sort(), ['bestellung', 'reklamation', 'termin', 'transport']);
	assert.equal(r.config.kalender.vorgangstyp, 'termin');
	assert.ok(r.config.bereiche.every((b) => b.aktiv));
});

test('Bereiche: nur "Ja" zählt; "Nein" und leer sind aus, Regeln bleiben für laufende Vorgänge', () => {
	const r = validiereConfig(allgemein({ ...schalter(true, null, false, 'ja'), kalender: KAL, vorgangsarten: { termin: { name: 'Terminanfrage' } } }), vier());
	assert.equal(r.gueltig, true, fehlerText(r));
	assert.deepEqual(r.config.aktive_vorgangstypen.sort(), ['reklamation', 'transport']);
	assert.ok(r.config.vorgangstypen.termin, 'Regeln ausgeschalteter Bereiche bleiben für laufende Vorgänge');
	assert.equal(r.config.kalender, null, 'Kalender aus, wenn Terminanfragen aus');
	assert.deepEqual(r.config.bereiche.map((b) => [b.schluessel, b.aktiv]), [['angebot', true], ['bestellung', false], ['termin', false], ['reklamation', true]]);
});

test('Bereiche: fehlerhafte Regeln eines ausgeschalteten Bereichs sind nur ein Hinweis', () => {
	const felder = [...vier(), feld({ vorgangstyp: 'termin', feldname: 'Uhrzeit', resolution_textbaustein: '' })];
	const aus = validiereConfig(allgemein(schalter(true, true, false, true)), felder);
	assert.equal(aus.gueltig, true, fehlerText(aus));
	assert.match(aus.hinweise.join('\n'), /Bereich "Terminanfragen" ist ausgeschaltet.*resolution_textbaustein: fehlt/);
	assert.equal(aus.config.vorgangstypen.termin, undefined, 'fehlerhafte Regeln werden nicht verwendet');
	const an = validiereConfig(allgemein(schalter(true, true, true, true)), felder);
	assert.equal(an.gueltig, false);
	assert.match(fehlerText(an), /resolution_textbaustein: fehlt/);
});

test('Bereiche: eingeschaltet ohne Felder ist ein Fehler; alles aus ist ein Fehler', () => {
	const r = validiereConfig(allgemein(schalter(true, true, true, true)), [feld(), feld({ vorgangstyp: 'bestellung', feldname: 'Menge', typ: 'zahl', validierungsregel: {} })]);
	assert.equal(r.gueltig, false);
	assert.match(fehlerText(r), /Bereich "Terminanfragen" ist eingeschaltet, hat aber keine aktiven Pflichtfelder/);
	assert.match(fehlerText(r), /Bereich "Reklamationen" ist eingeschaltet/);
	const alleAus = validiereConfig(allgemein(schalter(false, false, false, false)), vier());
	assert.equal(alleAus.gueltig, false);
	assert.match(fehlerText(alleAus), /keine aktiven Felder/);
});

test('Bereiche: Übersetzungen nur für eingeschaltete Bereiche Pflicht', () => {
	const ue = { en: { signatur: 'Regards', ki_hinweistext: 'AI', textbausteine: { Start_PLZ: 'Postcode?', Grund: 'Reason?' } } };
	const r = validiereConfig(allgemein({ ...schalter(true, false, false, true), uebersetzungen: ue }), vier());
	assert.equal(r.gueltig, true, fehlerText(r));
	const mitText = validiereConfig(allgemein({ ...schalter(true, false, false, true), uebersetzungen: { en: { ...ue.en, textbausteine: { ...ue.en.textbausteine, Menge: 'Qty?' } } } }), vier());
	assert.equal(mitText.gueltig, true, 'Texte ausgeschalteter Bereiche dürfen schon da sein');
});
