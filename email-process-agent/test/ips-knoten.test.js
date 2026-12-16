'use strict';
// IPS Angebotsüberwachung – Knoten, Teil 2: Einstellungen (Prüfung und Weiche) und die Code-Nodes des umgebauten
// Workflows, ausgeführt wie in n8n, mit erfundenen Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/ips');

const wf = h.workflow();
const E = h.EINSTELLUNGEN;
const mit = (aenderung) => ({ ...E, ...aenderung });
const fehlerVon = async (werte) => {
	try { await h.einstellungen(wf, { werte }); return null; } catch (e) { return e.message; }
};

// ================================================================ Einstellungen: gültige Werte
const GUELTIG = [
	...Array.from({ length: 30 }, (_, i) => [`tage ${i + 1}`, { tage: i + 1 }]),
	['anzahl 1', { anzahl: 1 }], ['anzahl 2', { anzahl: 2 }], ['anzahl 3', { anzahl: 3 }],
	['kunde_id kurz', { kunde_id: 'ab' }], ['kunde_id mit Zahlen', { kunde_id: 'kunde42' }], ['kunde_id Großbuchstaben', { kunde_id: 'IPS-Nord' }], ['kunde_id 41 Zeichen', { kunde_id: 'a'.repeat(41) }],
	['kunde_name mit Umlaut', { kunde_name: 'Müller Logistik GmbH' }], ['kunde_name mit &', { kunde_name: 'Schmidt & Söhne' }], ['kunde_name mit Punkt', { kunde_name: 'A.B.C. e.K.' }], ['kunde_name 80 Zeichen', { kunde_name: 'x'.repeat(80) }], ['kunde_name ein Buchstabe', { kunde_name: 'X' }], ['kunde_name mit Apostroph', { kunde_name: "O'Brien Ltd" }],
	['postfach Subdomain', { postfach: 'angebote@mail.firma.de' }], ['postfach mit Punkt', { postfach: 'max.muster@firma.de' }], ['postfach mit Plus', { postfach: 'angebote+ips@firma.de' }], ['postfach .com', { postfach: 'sales@example.com' }],
	['Chat-ID Gruppe', { telegram_chat_id: '-1001234567890' }], ['Chat-ID 5 Stellen', { telegram_chat_id: '12345' }], ['Chat-ID 20 Stellen', { telegram_chat_id: '1'.repeat(20) }], ['Chat-ID als Zahl', { telegram_chat_id: 987654321 }], ['Chat-ID negativ kurz', { telegram_chat_id: '-12345' }],
	['Kanal anderer Thread', { teams: { team_id: E.teams.team_id, channel_id: '19:abcdef@thread.skype' } }],
	['Team-ID Großbuchstaben', { teams: { team_id: 'ABCDEF00-1111-2222-3333-444444444444', channel_id: E.teams.channel_id } }],
];
for (const [name, aenderung] of GUELTIG) {
	test(`Einstellungen gültig: ${name} → Lauf startet`, async () => {
		const [o] = await h.einstellungen(wf, { werte: mit(aenderung) });
		assert.equal(o.weg, 'zeitplan');
		for (const [k, v] of Object.entries(aenderung)) if (k !== 'postfach' && k !== 'teams') assert.deepEqual(o.cfg[k], v);
	});
}

// ================================================================ Einstellungen: ungültige Werte
const UNGUELTIG = [
	['tage 0', { tage: 0 }, 'tage'], ['tage 31', { tage: 31 }, 'tage'], ['tage -1', { tage: -1 }, 'tage'], ['tage 2.5', { tage: 2.5 }, 'tage'], ['tage als Text', { tage: '3' }, 'tage'], ['tage null', { tage: null }, 'tage'],
	['anzahl 0', { anzahl: 0 }, 'anzahl'], ['anzahl 4', { anzahl: 4 }, 'anzahl'], ['anzahl -1', { anzahl: -1 }, 'anzahl'], ['anzahl 1.5', { anzahl: 1.5 }, 'anzahl'], ['anzahl als Text', { anzahl: '2' }, 'anzahl'],
	['kunde_id Umlaut', { kunde_id: 'müller' }, 'kunde_id'], ['kunde_id Punkt', { kunde_id: 'a.b' }, 'kunde_id'], ['kunde_id 42 Zeichen', { kunde_id: 'a'.repeat(42) }, 'kunde_id'], ['kunde_id beginnt mit -', { kunde_id: '-abc' }, 'kunde_id'], ['kunde_id Platzhalter', { kunde_id: '<kunde>' }, 'kunde_id'],
	['kunde_name < >', { kunde_name: 'A<b>' }, 'kunde_name'], ['kunde_name nur Tab', { kunde_name: '\t' }, 'kunde_name'], ['kunde_name null', { kunde_name: null }, 'kunde_name'], ['kunde_name >', { kunde_name: 'x > y' }, 'kunde_name'],
	['postfach ohne @', { postfach: 'firma.de' }, 'postfach'], ['postfach ohne Endung', { postfach: 'a@firma' }, 'postfach'], ['postfach Platzhalter', { postfach: '<postfach@ihre-domain.de>' }, 'postfach'], ['postfach mit Leerzeichen', { postfach: 'a b@firma.de' }, 'postfach'], ['postfach leer', { postfach: '' }, 'postfach'], ['postfach zwei @', { postfach: 'a@b@firma.de' }, 'postfach'],
	['Team-ID kein GUID', { teams: { team_id: '<team-id>', channel_id: E.teams.channel_id } }, 'teams.team_id'], ['Team-ID zu kurz', { teams: { team_id: '0000-1111', channel_id: E.teams.channel_id } }, 'teams.team_id'],
	['Kanal ohne 19:', { teams: { team_id: E.teams.team_id, channel_id: 'abc@thread.tacv2' } }, 'teams.channel_id'], ['Kanal Platzhalter', { teams: { team_id: E.teams.team_id, channel_id: '<kanal-id>' } }, 'teams.channel_id'],
	['teams fehlt', { teams: undefined }, 'teams.team_id'],
	['Chat-ID Buchstaben', { telegram_chat_id: 'abc' }, 'telegram_chat_id'], ['Chat-ID 4 Stellen', { telegram_chat_id: '1234' }, 'telegram_chat_id'], ['Chat-ID Platzhalter', { telegram_chat_id: '<chat-id>' }, 'telegram_chat_id'], ['Chat-ID leer', { telegram_chat_id: '' }, 'telegram_chat_id'], ['Chat-ID mit Leerzeichen', { telegram_chat_id: '123 456' }, 'telegram_chat_id'], ['Chat-ID 21 Stellen', { telegram_chat_id: '1'.repeat(21) }, 'telegram_chat_id'],
	['Kategorie offen fehlt', { kategorien: { nachgefasst: E.kategorien.nachgefasst, beantwortet: E.kategorien.beantwortet } }, 'kategorien.offen'], ['Kategorie ohne Namen', { kategorien: { ...E.kategorien, beantwortet: { name: ' ' } } }, 'kategorien.beantwortet'], ['Kategorien fehlen', { kategorien: undefined }, 'kategorien.offen'],
];
for (const [name, aenderung, feld] of UNGUELTIG) {
	test(`Einstellungen ungültig: ${name} → Fehler nennt "${feld}"`, async () => {
		const m = await fehlerVon(mit(aenderung));
		assert.ok(m && m.startsWith('Einstellungen unvollständig: '), String(m));
		assert.ok(m.includes(feld), m);
	});
}

// ================================================================ Einstellungen: Weiche
test('Weiche: Postfach wird klein geschrieben', async () => {
	const [o] = await h.einstellungen(wf, { werte: mit({ postfach: 'Angebote@FIRMA.de' }) });
	assert.equal(o.cfg.postfach, 'angebote@firma.de');
});
test('Weiche: Bei Fehler → weg "fehler" mit gelesenem Fehler', async () => {
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Fehler': { execution: { id: 9, error: { message: 'x', node: { name: 'Verlauf lesen' } } } } } });
	assert.equal(o.weg, 'fehler');
	assert.equal(o.fehler.node, 'Verlauf lesen');
	assert.equal(o.cfg.kunde_name, E.kunde_name);
});
for (const [aktion, weg] of [['nachfassen', 'nachfassen'], ['erfassen', 'erfassen'], ['irgendwas', 'erfassen'], ['', 'erfassen']]) {
	test(`Weiche: Einzelaufruf aktion "${aktion}" → weg "${weg}"`, async () => {
		const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': { aktion, graph_id: 'G', angebot_id: 'A', jetzt: '2026-12-17T10:00:00Z' } } });
		assert.equal(o.weg, weg);
		assert.equal(o.jetzt, '2026-12-17T10:00:00.000Z');
	});
}
test('Weiche: Einzelaufruf mit kaputtem "jetzt" → aktuelle Zeit', async () => {
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': { aktion: 'nachfassen', jetzt: 'kaputt' } } });
	assert.ok(Math.abs(new Date(o.jetzt).getTime() - Date.now()) < 60000);
});
for (const n of [1, 2, 5]) {
	test(`Weiche: ${n} neue gesendete Mail(s) → ${n} Einzelläufe "einzeln"`, async () => {
		const input = Array.from({ length: n }, (_, i) => ({ id: `G-${i}` }));
		const o = await h.einstellungen(wf, { daten: { 'Neue Mail in Gesendete Elemente': input }, input });
		assert.equal(o.length, n);
		assert.ok(o.every((x) => x.weg === 'einzeln' && x.aktion === 'erfassen'));
	});
}
test('Weiche: neue Mail ohne id wird übersprungen', async () => {
	const input = [{ id: 'G-1' }, {}, { id: '' }];
	const o = await h.einstellungen(wf, { daten: { 'Neue Mail in Gesendete Elemente': input }, input });
	assert.equal(o.length, 1);
});

// ================================================================ Entscheiden: Mailarten aus Verlauf und Empfänger-Suche
const JETZT = '2026-12-17T10:00:00.000Z';
const entscheidDaten = (verlauf, extra = {}) => ({ Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile(), 'Verlauf lesen': verlauf, ...extra });
const ARTEN = [
	['echte Antwort', h.mailVon('max@example.com', '2026-12-15T08:00:00Z'), 'speichern', 'antwort'],
	['Abwesenheitsnotiz', h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { subject: 'Automatische Antwort: Angebot' }), 'nachfassen', 'faellig'],
	['Unzustellbar-Meldung', h.mailVon('postmaster@example.com', '2026-12-14T09:05:00Z', { subject: 'Unzustellbar: Angebot' }), 'unzustellbar', 'unzustellbar'],
	['Kollege hat gestern selbst nachgefasst', { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: '2026-12-16T08:00:00Z', toRecipients: [{ emailAddress: { address: 'max@example.com' } }] }, 'speichern', 'selbst_nachgefasst'],
	['Kollege hat vor drei Tagen nachgefasst (Frist wieder abgelaufen)', { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: '2026-12-14T09:30:00Z', toRecipients: [{ emailAddress: { address: 'max@example.com' } }] }, 'nachfassen', 'faellig'],
	['interne Mail an Kollegen', { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: '2026-12-16T08:00:00Z', toRecipients: [{ emailAddress: { address: 'chef@firma.de' } }] }, 'nachfassen', 'faellig'],
	['Entwurf vom Kunden (Graph-Fehlfall)', h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { isDraft: true }), 'nachfassen', 'faellig'],
	['Mail vor dem Angebot', h.mailVon('max@example.com', '2026-12-13T08:00:00Z'), 'nachfassen', 'faellig'],
];
for (const [name, mail, weg, grund] of ARTEN) {
	test(`Entscheiden (Verlauf): ${name} → ${weg} (${grund})`, async () => {
		const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([mail])));
		assert.equal(o.weg, weg);
		assert.equal(o.grund, grund);
	});
	test(`Entscheiden (Empfänger-Suche): ${name} → ${weg} (${grund})`, async () => {
		const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([mail])], entscheidDaten(h.graphAntwort([])));
		assert.equal(o.weg, weg);
		assert.equal(o.grund, grund);
	});
}
test('Entscheiden: Antwort und Unzustellbar zusammen → Antwort gewinnt', async () => {
	const v = [h.mailVon('postmaster@example.com', '2026-12-14T09:05:00Z', { subject: 'Unzustellbar' }), h.mailVon('einkauf@example.com', '2026-12-15T08:00:00Z')];
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort(v)));
	assert.equal(o.weg, 'speichern');
	assert.equal(o.kategorie, 'beantwortet');
});
test('Entscheiden: Unzustellbar → Status beendet, keine Kategorie, Löschfrist gesetzt', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('mailer-daemon@example.com', '2026-12-14T09:05:00Z')])));
	assert.equal(o.aenderung.status, 'beendet');
	assert.equal(o.kategorie, null);
	assert.equal(o.aenderung.loeschen_ab, '2027-01-16T10:00:00.000Z');
});
test('Entscheiden: selbst nachgefasst → neue Frist ab der Mail des Kollegen, sonst nichts geändert', async () => {
	const m = { from: { emailAddress: { address: 'kollege@firma.de' } }, sentDateTime: '2026-12-16T08:00:00.000Z', toRecipients: [{ emailAddress: { address: 'max@example.com' } }] };
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([m])));
	assert.deepEqual(Object.keys(o.aenderung).sort(), ['faellig_am', 'grund']);
	assert.equal(o.aenderung.faellig_am, '2026-12-19T08:00:00.000Z');
});
for (const status of ['beantwortet', 'nachgefasst', 'beendet']) {
	test(`Entscheiden: Zeile mit Status "${status}" → nichts tun`, async () => {
		assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([]), { 'Angebot lesen': h.zeile({ status }) })), []);
	});
}
for (const nr of [0, 1, 2]) {
	test(`Entscheiden: bisher ${nr} Runde(n) → Runde ${nr + 1}`, async () => {
		const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([]), { 'Angebot lesen': h.zeile({ nachfass_nr: nr }) }));
		assert.equal(o.nr, nr + 1);
	});
}
for (const code of [0, 201, 204, 400, 401, 403, 404, 429, 500, 503]) {
	test(`Entscheiden: Verlauf mit HTTP ${code} → nichts tun (nächster Lauf versucht es)`, async () => {
		assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten({ statusCode: code, body: { value: [] } })), []);
	});
}
for (const tage of [1, 7, 30, 90]) {
	test(`Entscheiden: Aufbewahrung ${tage} Tage nach Antwort`, async () => {
		const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('max@example.com', '2026-12-15T08:00:00Z')]), { Einstellungen: h.einst(JETZT, mit({ aufbewahrung_tage: tage })) }));
		assert.equal(o.aenderung.loeschen_ab, new Date(new Date(JETZT).getTime() + tage * 86400000).toISOString());
	});
}

// ================================================================ Kategorie bestimmen / berechnen
const kat = (daten) => h.code(wf, 'Kategorie bestimmen', [{}], { Einstellungen: h.einst(JETZT), ...daten });
test('Kategorie: neu gemerkt → "Angebot offen" (gelb)', async () => {
	const [o] = await kat({ 'Angebot merken': {}, 'Angebot prüfen': { angebot_message_id: '<a@firma.de>' } });
	assert.deepEqual([o.name, o.farbe, o.internet_message_id], ['Angebot offen', 'preset3', '<a@firma.de>']);
});
test('Kategorie: nachgefasst → "Angebot nachgefasst" (orange)', async () => {
	const [o] = await kat({ 'Angebot fortschreiben': {}, 'Angebot lesen': h.zeile() });
	assert.deepEqual([o.name, o.farbe], ['Angebot nachgefasst', 'preset1']);
});
test('Kategorie: beantwortet → "Angebot beantwortet" (grün)', async () => {
	const [o] = await kat({ 'Angebot abschließen': {}, 'Angebot lesen': h.zeile(), Entscheiden: { kategorie: 'beantwortet' } });
	assert.deepEqual([o.name, o.farbe], ['Angebot beantwortet', 'preset4']);
});
test('Kategorie: unzustellbar abgeschlossen → keine Kategorie', async () => {
	assert.deepEqual(await kat({ 'Angebot abschließen': {}, 'Angebot lesen': h.zeile(), Entscheiden: { kategorie: null } }), []);
});
test('Kategorie: ohne Message-ID → nichts', async () => {
	assert.deepEqual(await kat({ 'Angebot merken': {}, 'Angebot prüfen': { angebot_message_id: '' } }), []);
});
test('Kategorie: nichts gelaufen → nichts', async () => {
	assert.deepEqual(await kat({}), []);
});
test('Kategorie: "alle" enthält die drei eigenen Namen', async () => {
	const [o] = await kat({ 'Angebot fortschreiben': {}, 'Angebot lesen': h.zeile() });
	assert.deepEqual(o.alle, ['Angebot offen', 'Angebot nachgefasst', 'Angebot beantwortet']);
});
test('Kategorie: eigene Namen aus den Einstellungen, Farbe fehlt → preset7', async () => {
	const werte = mit({ kategorien: { offen: { name: 'Offen!' }, nachgefasst: { name: 'Nachgehakt' }, beantwortet: { name: 'Erledigt' } } });
	const [o] = await h.code(wf, 'Kategorie bestimmen', [{}], { Einstellungen: h.einst(JETZT, werte), 'Angebot merken': {}, 'Angebot prüfen': { angebot_message_id: '<a@firma.de>' } });
	assert.deepEqual([o.name, o.farbe], ['Offen!', 'preset7']);
});
const ALLE = ['Angebot offen', 'Angebot nachgefasst', 'Angebot beantwortet'];
const BERECHNEN = [
	['keine Kategorien', [], ['Angebot nachgefasst']],
	['alte eigene wird ersetzt', ['Angebot offen'], ['Angebot nachgefasst']],
	['fremde bleiben', ['Kunde A', 'Wichtig'], ['Kunde A', 'Wichtig', 'Angebot nachgefasst']],
	['fremde und eigene gemischt', ['Wichtig', 'Angebot offen', 'Rot'], ['Wichtig', 'Rot', 'Angebot nachgefasst']],
	['schon gesetzt → einmal', ['Angebot nachgefasst'], ['Angebot nachgefasst']],
	['alle drei eigenen vorhanden', ALLE, ['Angebot nachgefasst']],
];
for (const [name, vorher, nachher] of BERECHNEN) {
	test(`Kategorien berechnen: ${name}`, async () => {
		const o = await h.code(wf, 'Kategorien berechnen', [{ statusCode: 200, body: { value: [{ id: 'G-1', categories: vorher }] } }], { 'Kategorie bestimmen': { name: 'Angebot nachgefasst', alle: ALLE } });
		assert.deepEqual(o, [{ graph_id: 'G-1', categories: nachher }]);
	});
}
for (const r of [{ statusCode: 404, body: {} }, { statusCode: 200, body: {} }, {}, { statusCode: 200, body: { value: [] } }]) {
	test(`Kategorien berechnen: Suche ${JSON.stringify(r).slice(0, 40)} → nichts setzen`, async () => {
		assert.deepEqual(await h.code(wf, 'Kategorien berechnen', [r], { 'Kategorie bestimmen': { name: 'x', alle: ALLE } }), []);
	});
}

// ================================================================ Fällige aufteilen / Antwortsuche
for (const n of [0, 1, 2, 10, 49, 50, 51, 120]) {
	test(`Fällige aufteilen: ${n} fällige → ${Math.min(n, 50)} Einzelläufe`, async () => {
		const zeilen = Array.from({ length: n }, (_, i) => h.zeile({ id: i + 1, angebot_id: `A-${i}`, faellig_am: new Date(Date.UTC(2026, 11, 1) + i * 60000).toISOString() }));
		const o = await h.code(wf, 'Fällige aufteilen', zeilen.length ? zeilen : [{}], { Einstellungen: h.einst(JETZT) });
		assert.equal(o.length, Math.min(n, 50));
		assert.ok(o.every((x) => x.aktion === 'nachfassen' && x.jetzt === JETZT && x.graph_id === ''));
	});
}
for (const n of [0, 1, 3, 10, 11, 25]) {
	test(`Antwortsuche: ${n} Empfänger → höchstens 10 Absender im Filter`, async () => {
		const an = Array.from({ length: n }, (_, i) => ({ adresse: `p${i}@example.com`, name: '' }));
		const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ empfaenger: JSON.stringify({ an, cc: [] }) })]);
		const anzahl = (o.filter_absender.match(/from\/emailAddress\/address eq/g) || []).length;
		assert.equal(anzahl, n === 0 ? 1 : Math.min(n, 10));
		if (n === 0) assert.ok(o.filter_absender.includes('niemand@example.invalid'));
	});
}

// ================================================================ Nachfass-Text, Meldung, Fortschreiben, Unzustellbar
const textDaten = (werte, nr = 1, zeile = h.zeile()) => ({ Einstellungen: h.einst(JETZT, werte), 'Angebot lesen': zeile, Entscheiden: { nr } });
const TEXTE = [
	['de', 'Sie', 1, 'ob Sie unser Angebot vom 14.12.2026 erhalten haben'],
	['de', 'Sie', 2, 'Ist es für Sie noch interessant'],
	['de', 'Du', 1, 'ob du unser Angebot vom 14.12.2026 erhalten hast'],
	['de', 'Du', 2, 'Ist es für dich noch interessant'],
	['en', 'Sie', 1, 'whether you received our offer of 14 December 2026'],
	['en', 'Du', 2, 'we are following up once more on our offer of 14 December 2026'],
];
for (const [sprache, anrede_stil, nr, satz] of TEXTE) {
	test(`Nachfass-Text: ${sprache}/${anrede_stil}, Runde ${nr} → "${satz.slice(0, 40)}…"`, async () => {
		const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(mit({ sprache, anrede_stil }), nr));
		assert.ok(o.html.includes(satz), o.html.slice(0, 300));
	});
}
test('Nachfass-Text: höchstens 20 Empfänger in An', async () => {
	const an = Array.from({ length: 30 }, (_, i) => ({ adresse: `p${i}@example.com`, name: '' }));
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(E, 1, h.zeile({ empfaenger: JSON.stringify({ an, cc: [] }) })));
	assert.equal(o.an.length, 20);
});
for (const tage of [1, 2, 3, 5, 10]) {
	test(`Meldung: Angebot vor ${tage} Tag(en) verschickt → "seit ${tage} Tag${tage === 1 ? '' : 'en'}"`, async () => {
		const jetzt = new Date(new Date(h.zeile().gesendet_am).getTime() + tage * 86400000).toISOString();
		const [o] = await h.code(wf, 'Meldung bauen', [{}], { Einstellungen: h.einst(jetzt), 'Angebot lesen': h.zeile() });
		const k = JSON.parse(o.payload.attachments[0].content);
		assert.ok(k.body[1].text.includes(`seit ${tage} Tag${tage === 1 ? '' : 'en'} unbeantwortet`), k.body[1].text);
	});
}
for (const [id, knoepfe] of [['AAMkAGI2THVSAAA=AbCdEf-123_xyz+/0987654321', 2], ['kurz', 0], ['', 0], ['A'.repeat(401), 0], ['ungültig mit Leerzeichen und so weiter', 0], ['A'.repeat(20), 2]]) {
	test(`Meldung: Entwurf-ID "${id.slice(0, 20)}…" → ${knoepfe} Knöpfe`, async () => {
		const [o] = await h.code(wf, 'Meldung bauen', [{ id }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile() });
		assert.equal((JSON.parse(o.payload.attachments[0].content).actions || []).length, knoepfe);
	});
}
for (const [code, grund] of [[201, ''], [200, 'teams_fehlgeschlagen'], [202, 'teams_fehlgeschlagen'], [400, 'teams_fehlgeschlagen'], [403, 'teams_fehlgeschlagen'], [500, 'teams_fehlgeschlagen'], ['201', '']]) {
	test(`Fortschreiben: Teams antwortet ${JSON.stringify(code)} → Grund "${grund}"`, async () => {
		const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: code }], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile(), 'Meldung bauen': { entwurf_id: 'E' } });
		assert.equal(o.grund, grund);
	});
}
test('Unzustellbar-Meldung: Teams-Karte „Angebot nicht zugestellt“ in den Kanal aus den Einstellungen', async () => {
	const [o] = await h.code(wf, 'Unzustellbar-Meldung bauen', [{}], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile() });
	assert.equal(o.team_id, E.teams.team_id);
	assert.equal(o.channel_id, E.teams.channel_id);
	const k = JSON.parse(o.payload.attachments[0].content);
	assert.equal(k.body[0].text, 'Angebot nicht zugestellt');
	assert.equal(k.body[0].color, 'attention');
	assert.ok(k.body.some((b) => b.text.includes('Für dieses Angebot wird nicht nachgefasst')));
});
test('Unzustellbar-Meldung: Empfänger und Betreff stehen auf der Karte', async () => {
	const [o] = await h.code(wf, 'Unzustellbar-Meldung bauen', [{}], { Einstellungen: h.einst(JETZT), 'Angebot lesen': h.zeile() });
	const t = JSON.parse(o.payload.attachments[0].content).body.map((b) => b.text).join('\n');
	assert.ok(t.includes('max@example.com'));
	assert.ok(t.includes('Betreff: Angebot Transport Köln – Bonn'));
});

// ================================================================ Telegram-Knoten im Workflow
test('Telegram: Fehlermeldung und Zustand nutzen beide den Kundennamen aus den Einstellungen', async () => {
	const e = { ...h.einst(JETZT, mit({ kunde_name: 'Müller Logistik GmbH' })), weg: 'fehler', fehler: { art: 'ausfuehrung', node: 'X', meldung: 'y', url: '' } };
	const [f] = await h.code(wf, 'Fehlermeldung bauen', [e], { Einstellungen: e });
	assert.equal(f.text.split('\n')[0], '🏢 Müller Logistik GmbH');
	const [z] = await h.code(wf, 'Zustand prüfen', [{ statusCode: 500 }], { Einstellungen: h.einst(JETZT, mit({ kunde_name: 'Müller Logistik GmbH' })), 'Postfach prüfen': { statusCode: 200 } });
	assert.equal(z.text.split('\n')[0], '🏢 Müller Logistik GmbH');
});
test('Telegram: Knoten sendet ohne Werbezeile und ohne Link-Vorschau, Fehler halten den Lauf nicht an', () => {
	const t = h.node(wf, 'Telegram senden');
	assert.equal(t.parameters.additionalFields.appendAttribution, false);
	assert.equal(t.parameters.additionalFields.disable_web_page_preview, true);
	assert.equal(t.onError, 'continueRegularOutput');
});
