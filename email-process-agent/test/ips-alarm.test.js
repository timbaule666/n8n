'use strict';
// IPS Angebotsüberwachung: Telegram-Meldung an den Betreiber, wenn der Workflow hängt.
const test = require('node:test');
const assert = require('node:assert/strict');
const al = require('../src/ipsAlarm');
const h = require('./helpers/ips');

const wf = h.workflow();
const JETZT = '2026-12-17T10:00:00.000Z';
const STUNDE = 3600000;
const vor = (stunden) => new Date(new Date(JETZT).getTime() - stunden * STUNDE).toISOString();
const zustand = (extra = {}, speicher = {}) => al.zustandPruefen({ kunde_name: 'Testkunde GmbH', kunde_id: 'test-kunde', postfach_status: 200, teams_status: 200, faellige: [], jetzt: JETZT, zone: 'Europe/Berlin', speicher, ...extra });

// ---------------------------------------------------------------- maskieren
const MASKEN = [
	['Fehler bei max@example.com', 'Fehler bei ***@***'],
	['Postfach angebote@firma.de nicht gefunden', 'Postfach ***@*** nicht gefunden'],
	['<max.muster@example.co.uk> abgelehnt', '<***@***> abgelehnt'],
	['zwei: a@b.de, c@d.org', 'zwei: ***@***, ***@***'],
	['ohne Adresse', 'ohne Adresse'],
	['  viele   Leerzeichen\nund Zeilen  ', 'viele Leerzeichen und Zeilen'],
];
for (const [ein, aus] of MASKEN) {
	test(`Maskieren: "${ein.slice(0, 30)}"`, () => {
		assert.equal(al.maskieren(ein), aus);
	});
}

test('Maskieren: lange Texte werden gekürzt', () => {
	const t = al.maskieren('x'.repeat(1000));
	assert.equal(t.length, 300);
	assert.ok(t.endsWith('…'));
});

test('Maskieren: null/undefined → leer', () => {
	assert.equal(al.maskieren(null), '');
	assert.equal(al.maskieren(undefined), '');
});

// ---------------------------------------------------------------- fehlerLesen
test('Fehler lesen: Ausführungsfehler mit Schritt, Meldung und Link', () => {
	const f = al.fehlerLesen({ execution: { id: '123', url: 'https://x.app.n8n.cloud/workflow/a/executions/123', error: { message: 'Request failed with status code 401', node: { name: 'Verlauf lesen' } }, lastNodeExecuted: 'Verlauf lesen' }, workflow: { id: 'a', name: 'IPS' } });
	assert.deepEqual(f, { art: 'ausfuehrung', node: 'Verlauf lesen', meldung: 'Request failed with status code 401', url: 'https://x.app.n8n.cloud/workflow/a/executions/123', execution_id: '123' });
});

test('Fehler lesen: ohne Node im Fehler → zuletzt ausgeführter Schritt', () => {
	assert.equal(al.fehlerLesen({ execution: { id: '1', error: { message: 'x' }, lastNodeExecuted: 'Angebot merken' } }).node, 'Angebot merken');
});

test('Fehler lesen: Auslöserfehler (z. B. Outlook-Abfrage)', () => {
	const f = al.fehlerLesen({ trigger: { error: { message: 'Authorization failed' }, mode: 'trigger' }, workflow: { id: 'a' } });
	assert.equal(f.art, 'ausloeser');
	assert.equal(f.meldung, 'Authorization failed');
	assert.equal(f.url, '');
});

test('Fehler lesen: Adressen im Fehlertext werden unkenntlich gemacht', () => {
	assert.equal(al.fehlerLesen({ execution: { id: '1', error: { message: 'Mailbox max@example.com not found' } } }).meldung, 'Mailbox ***@*** not found');
});

test('Fehler lesen: unsicherer Link wird verworfen', () => {
	assert.equal(al.fehlerLesen({ execution: { id: '1', url: 'javascript:alert(1)', error: { message: 'x' } } }).url, '');
});

test('Fehler lesen: leere Eingabe → unbekannter Fehler', () => {
	assert.equal(al.fehlerLesen(null).meldung, 'unbekannter Fehler');
	assert.equal(al.fehlerLesen({}).meldung, 'unbekannter Fehler');
});

test('Fehler lesen: Beschreibung statt Meldung wird genommen', () => {
	assert.equal(al.fehlerLesen({ execution: { id: '1', error: { description: 'Timeout' } } }).meldung, 'Timeout');
});

// ---------------------------------------------------------------- fehlerMeldung (entprellt)
const FEHLER = { art: 'ausfuehrung', node: 'Verlauf lesen', meldung: 'HTTP 401', url: 'https://x.app.n8n.cloud/e/1', execution_id: '1' };

test('Fehlermeldung: Text mit Kunde, Schritt, Fehler, Zeit und Link', () => {
	const t = al.fehlerMeldung({ kunde_name: 'Testkunde GmbH', kunde_id: 'test-kunde', fehler: FEHLER, jetzt: JETZT, zone: 'Europe/Berlin', speicher: {} });
	assert.ok(t.startsWith('🏢 Testkunde GmbH\n⚠️ IPS Angebotsüberwachung (test-kunde)'), t);
	assert.ok(t.includes('Ein Lauf ist mit Fehler abgebrochen.'));
	assert.ok(t.includes('Schritt: Verlauf lesen'));
	assert.ok(t.includes('Fehler: HTTP 401'));
	assert.ok(t.includes('Zeit: 17.12.2026, 11:00 Uhr'));
	assert.ok(t.includes('Ausführung: https://x.app.n8n.cloud/e/1'));
});

test('Fehlermeldung: Auslöserfehler wird so benannt', () => {
	assert.ok(al.fehlerMeldung({ kunde_id: 'k1', fehler: { ...FEHLER, art: 'ausloeser' }, jetzt: JETZT, speicher: {} }).includes('Ein Auslöser ist fehlgeschlagen.'));
});

test('Fehlermeldung: gleicher Fehler innerhalb von 6 Stunden nur einmal', () => {
	const s = {};
	assert.ok(al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: JETZT, speicher: s }));
	assert.equal(al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: new Date(new Date(JETZT).getTime() + 5 * STUNDE).toISOString(), speicher: s }), null);
});

test('Fehlermeldung: nach 6 Stunden wird erneut gemeldet', () => {
	const s = {};
	al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: JETZT, speicher: s });
	assert.ok(al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: new Date(new Date(JETZT).getTime() + 6 * STUNDE).toISOString(), speicher: s }));
});

test('Fehlermeldung: anderer Fehler wird sofort gemeldet', () => {
	const s = {};
	al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: JETZT, speicher: s });
	assert.ok(al.fehlerMeldung({ kunde_id: 'k1', fehler: { ...FEHLER, meldung: 'HTTP 500' }, jetzt: JETZT, speicher: s }));
});

test('Fehlermeldung: anderer Schritt mit gleichem Fehler wird sofort gemeldet', () => {
	const s = {};
	al.fehlerMeldung({ kunde_id: 'k1', fehler: FEHLER, jetzt: JETZT, speicher: s });
	assert.ok(al.fehlerMeldung({ kunde_id: 'k1', fehler: { ...FEHLER, node: 'Angebot merken' }, jetzt: JETZT, speicher: s }));
});

test('Fehlermeldung: ohne Link und Schritt fehlen die Zeilen', () => {
	const t = al.fehlerMeldung({ kunde_id: 'k1', fehler: { art: 'ausfuehrung', node: '', meldung: 'x', url: '' }, jetzt: JETZT, speicher: {} });
	assert.ok(!t.includes('Schritt:'));
	assert.ok(!t.includes('Ausführung:'));
});

test('Entprellen: Einträge älter als 7 Tage werden aufgeräumt', () => {
	const s = { ips_alarm: { alt: new Date(JETZT).getTime() - 8 * 24 * STUNDE, kaputt: 'x' } };
	al.entprellen(s, 'neu', JETZT, 6);
	assert.deepEqual(Object.keys(s.ips_alarm), ['neu']);
});

test('Entprellen: ohne Speicher funktioniert es trotzdem (meldet immer)', () => {
	assert.equal(al.entprellen(undefined, 'x', JETZT, 6), true);
});

// ---------------------------------------------------------------- zustandPruefen
test('Zustand: alles in Ordnung → keine Meldung', () => {
	assert.deepEqual(zustand(), { probleme: [], text: null });
});

const STATUS = [
	[401, 200, 'Outlook-Postfach: Anmeldung abgelaufen oder keine Berechtigung (HTTP 401)'],
	[403, 200, 'Outlook-Postfach: Anmeldung abgelaufen oder keine Berechtigung (HTTP 403)'],
	[500, 200, 'Outlook-Postfach nicht erreichbar (HTTP 500)'],
	[undefined, 200, 'Outlook-Postfach nicht erreichbar (HTTP keine Antwort)'],
	[200, 401, 'Teams-Kanal: Anmeldung abgelaufen oder keine Berechtigung (HTTP 401)'],
	[200, 404, 'Teams-Kanal nicht erreichbar (HTTP 404)'],
	[200, undefined, 'Teams-Kanal nicht erreichbar (HTTP keine Antwort)'],
];
for (const [p, t, erwartet] of STATUS) {
	test(`Zustand: Postfach ${p}, Teams ${t} → "${erwartet.slice(0, 45)}"`, () => {
		const r = zustand({ postfach_status: p, teams_status: t });
		assert.equal(r.probleme.length, 1);
		assert.ok(r.probleme[0].startsWith(erwartet), r.probleme[0]);
		assert.ok(r.text.startsWith('🏢 Testkunde GmbH\n⚠️ IPS Angebotsüberwachung (test-kunde)'), r.text);
	});
}

test('Zustand: beide nicht erreichbar → zwei Punkte in einer Meldung', () => {
	const r = zustand({ postfach_status: 401, teams_status: 401 });
	assert.equal(r.probleme.length, 2);
	assert.equal((r.text.match(/^• /gm) || []).length, 2);
});

test('Zustand: lange fällige Angebote werden NICHT gemeldet (nur technische Fehler)', () => {
	assert.equal(zustand({ faellige: [{ angebot_id: 'A-1', faellig_am: vor(30) }, { angebot_id: 'A-2', faellig_am: vor(100) }] }).text, null);
});

test('Zustand: gleiches Problem wird höchstens einmal am Tag gemeldet', () => {
	const s = {};
	assert.ok(zustand({ postfach_status: 401 }, s).text);
	assert.equal(al.zustandPruefen({ kunde_id: 'k', postfach_status: 401, teams_status: 200, jetzt: new Date(new Date(JETZT).getTime() + STUNDE).toISOString(), speicher: s }).text, null);
	assert.equal(al.zustandPruefen({ kunde_id: 'k', postfach_status: 401, teams_status: 200, jetzt: new Date(new Date(JETZT).getTime() + 23 * STUNDE).toISOString(), speicher: s }).text, null);
	assert.ok(al.zustandPruefen({ kunde_id: 'k', postfach_status: 401, teams_status: 200, jetzt: new Date(new Date(JETZT).getTime() + 24 * STUNDE).toISOString(), speicher: s }).text);
});

test('Zustand: neues zusätzliches Problem wird sofort gemeldet', () => {
	const s = {};
	zustand({ postfach_status: 401 }, s);
	assert.ok(zustand({ postfach_status: 401, teams_status: 401 }, s).text);
});

test('Zustand: nach einem Problem kommt einmal "wieder in Ordnung"', () => {
	const s = {};
	zustand({ postfach_status: 401 }, s);
	const r = zustand({}, s);
	assert.ok(r.text.startsWith('🏢 Testkunde GmbH\n✅ IPS Angebotsüberwachung (test-kunde)'), r.text);
	assert.ok(r.text.includes('Wieder in Ordnung'));
	assert.equal(zustand({}, s).text, null);
});

test('Zustand: Meldung nennt die Zeit beim Kunden', () => {
	assert.ok(zustand({ postfach_status: 500 }).text.includes('Zeit: 17.12.2026, 11:00 Uhr'));
});

test('Zustand: ohne Speicher wird trotzdem gemeldet', () => {
	assert.ok(al.zustandPruefen({ kunde_id: 'k', postfach_status: 401, teams_status: 200, jetzt: JETZT }).text);
});

test('Konstanten: Fehler-Sperre 6 h, Zustand-Sperre 24 h, keine Hänger-Prüfung', () => {
	assert.deepEqual([al.FEHLER_SPERRE_STUNDEN, al.ZUSTAND_SPERRE_STUNDEN], [6, 24]);
	assert.equal(al.HAENGER_STUNDEN, undefined);
});

test('Kundenname: steht immer in der ersten Zeile', () => {
	assert.equal(al.kundeZeile('Müller Logistik GmbH', 'mueller'), '🏢 Müller Logistik GmbH');
	assert.equal(al.fehlerMeldung({ kunde_name: 'Müller Logistik GmbH', kunde_id: 'mueller', fehler: FEHLER, jetzt: JETZT, speicher: {} }).split('\n')[0], '🏢 Müller Logistik GmbH');
	assert.equal(al.zustandPruefen({ kunde_name: 'Müller Logistik GmbH', kunde_id: 'mueller', postfach_status: 401, teams_status: 200, jetzt: JETZT }).text.split('\n')[0], '🏢 Müller Logistik GmbH');
});

test('Kundenname: ohne Namen → Kürzel, ohne beides → "Unbekannter Kunde"', () => {
	assert.equal(al.kundeZeile('', 'mueller'), '🏢 mueller');
	assert.equal(al.kundeZeile('  ', ''), '🏢 Unbekannter Kunde');
	assert.equal(al.kundeZeile(undefined, undefined), '🏢 Unbekannter Kunde');
});

test('Kundenname: Zeilenumbrüche werden entfernt, Länge begrenzt', () => {
	assert.equal(al.kundeZeile('Müller\nLogistik', 'm'), '🏢 Müller Logistik');
	assert.equal(al.kundeZeile('x'.repeat(200), 'm').length, 2 + 1 + 80);
});

// ================================================================ im Workflow
test('Workflow: Error Trigger "Bei Fehler" startet den eigenen Fehlerweg', () => {
	assert.equal(h.node(wf, 'Bei Fehler').type, 'n8n-nodes-base.errorTrigger');
	assert.deepEqual(wf.connections['Bei Fehler'].main[0].map((x) => x.node), ['Einstellungen']);
});

test('Workflow: Fehlerweg und Zustandsprüfung enden im selben Telegram-Node', () => {
	assert.deepEqual(wf.connections['Fehlermeldung bauen'].main[0].map((x) => x.node), ['Telegram senden']);
	assert.deepEqual(wf.connections['Zustand prüfen'].main[0].map((x) => x.node), ['Telegram senden']);
});

test('Workflow: Zustandsprüfung hängt am Zeitplan: Postfach → Teams → Zustand', () => {
	assert.deepEqual(wf.connections['Postfach prüfen'].main[0].map((x) => x.node), ['Teams prüfen']);
	assert.deepEqual(wf.connections['Teams prüfen'].main[0].map((x) => x.node), ['Zustand prüfen']);
});

test('Workflow: Zustandsprüfung liegt unter den anderen Zeitplan-Zweigen (läuft nach dem Lesen der fälligen Angebote)', () => {
	const y = (n) => h.node(wf, n).position[1];
	assert.ok(y('Postfach prüfen') > y('Fällige Angebote lesen'));
	assert.ok(y('Postfach prüfen') > y('Alte Einträge löschen'));
});

test('Workflow: Telegram-Node sendet nur Text an die Chat-ID, ohne Werbezeile', () => {
	const p = h.node(wf, 'Telegram senden').parameters;
	assert.equal(p.operation, 'sendMessage');
	assert.equal(p.chatId, '={{ $json.chat_id }}');
	assert.equal(p.text, '={{ $json.text }}');
	assert.equal(p.additionalFields.appendAttribution, false);
	assert.equal(p.additionalFields.parse_mode, undefined);
});

test('Workflow: Telegram-Fehler lösen keinen neuen Fehlerlauf aus', () => {
	assert.equal(h.node(wf, 'Telegram senden').onError, 'continueRegularOutput');
});

test('Workflow: Prüfabfragen werfen keinen Fehler (Status wird ausgewertet)', () => {
	assert.equal(h.node(wf, 'Postfach prüfen').parameters.options.response.response.neverError, true);
	assert.equal(h.node(wf, 'Teams prüfen').parameters.options.response.response.neverError, true);
	assert.equal(h.node(wf, 'Postfach prüfen').executeOnce, true);
	assert.equal(h.node(wf, 'Teams prüfen').executeOnce, true);
});

test('Workflow: Prüfabfragen nur lesend (GET) und mit dem richtigen Zugang', () => {
	assert.equal(h.node(wf, 'Postfach prüfen').parameters.method, 'GET');
	assert.equal(h.node(wf, 'Postfach prüfen').parameters.nodeCredentialType, 'microsoftOutlookOAuth2Api');
	assert.equal(h.node(wf, 'Teams prüfen').parameters.method, 'GET');
	assert.equal(h.node(wf, 'Teams prüfen').parameters.nodeCredentialType, 'microsoftTeamsOAuth2Api');
});

test('Einstellungen: Fehlerlauf → weg "fehler" mit gelesenem Fehler', async () => {
	const fehler = { execution: { id: '9', url: 'https://x.app.n8n.cloud/e/9', error: { message: 'kaputt bei max@example.com' }, lastNodeExecuted: 'Entscheiden' } };
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Fehler': fehler }, input: [fehler] });
	assert.equal(o.weg, 'fehler');
	assert.equal(o.fehler.node, 'Entscheiden');
	assert.equal(o.fehler.meldung, 'kaputt bei ***@***');
});

for (const [name, wert] of [['Platzhalter', '<chat-id>'], ['zu kurz', '1234'], ['Buchstaben', 'abc12345'], ['leer', '']]) {
	test(`Einstellungen: Telegram-Chat-ID ${name} → Abbruch`, async () => {
		await assert.rejects(h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, telegram_chat_id: wert } }), /telegram_chat_id/);
	});
}

for (const wert of ['123456789', '-1001234567890', 123456789]) {
	test(`Einstellungen: Telegram-Chat-ID ${JSON.stringify(wert)} ist gültig`, async () => {
		const [o] = await h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, telegram_chat_id: wert } });
		assert.equal(o.weg, 'zeitplan');
	});
}

test('Fehlermeldung bauen: Text und Chat-ID aus den Einstellungen', async () => {
	const e = { ...h.einst(JETZT), weg: 'fehler', fehler: FEHLER };
	const [o] = await h.code(wf, 'Fehlermeldung bauen', [e], { Einstellungen: e });
	assert.equal(o.chat_id, '123456789');
	assert.equal(o.text.split('\n')[0], '🏢 Testkunde GmbH');
	assert.ok(o.text.includes('Schritt: Verlauf lesen'));
});

test('Fehlermeldung bauen: zweites Mal gleich → nichts (entprellt über Workflow-Speicher)', async () => {
	const e = { ...h.einst(JETZT), weg: 'fehler', fehler: FEHLER };
	const speicher = {};
	assert.equal((await h.code(wf, 'Fehlermeldung bauen', [e], { Einstellungen: e }, undefined, speicher)).length, 1);
	assert.equal((await h.code(wf, 'Fehlermeldung bauen', [e], { Einstellungen: e }, undefined, speicher)).length, 0);
});

const zDaten = (postfach, faellige = [{}]) => ({ Einstellungen: h.einst(JETZT), 'Postfach prüfen': { statusCode: postfach }, 'Fällige Angebote lesen': faellige });

test('Zustand prüfen (Node): alles erreichbar → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(200)), []);
});

test('Zustand prüfen (Node): Outlook-Anmeldung abgelaufen → Telegram-Text', async () => {
	const [o] = await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(401));
	assert.equal(o.chat_id, '123456789');
	assert.ok(o.text.startsWith('🏢 Testkunde GmbH\n'), o.text);
	assert.ok(o.text.includes('Outlook-Postfach: Anmeldung abgelaufen'));
});

test('Zustand prüfen (Node): Teams nicht erreichbar → Telegram-Text', async () => {
	const [o] = await h.code(wf, 'Zustand prüfen', [{ statusCode: 404 }], zDaten(200));
	assert.ok(o.text.includes('Teams-Kanal nicht erreichbar (HTTP 404)'));
});

test('Zustand prüfen (Node): lange fälliges Angebot → keine Telegram-Meldung', async () => {
	assert.deepEqual(await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(200, [h.zeile({ faellig_am: vor(30) })])), []);
});

test('Zustand prüfen (Node): liest die fälligen Angebote gar nicht', () => {
	assert.ok(!wf.nodes.find((n) => n.name === 'Zustand prüfen').parameters.jsCode.includes('Fällige Angebote lesen'));
});

test('Zustand prüfen (Node): fällige Angebote nicht gelesen → kein Fehler', async () => {
	assert.deepEqual(await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], { Einstellungen: h.einst(JETZT), 'Postfach prüfen': { statusCode: 200 } }), []);
});

test('Zustand prüfen (Node): gleiches Problem im nächsten Lauf → nichts (entprellt)', async () => {
	const speicher = {};
	assert.equal((await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(401), undefined, speicher)).length, 1);
	assert.equal((await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(401), undefined, speicher)).length, 0);
});

test('Datenschutz: Telegram-Texte enthalten keine Empfängeradressen der Angebote', async () => {
	const [o] = await h.code(wf, 'Zustand prüfen', [{ statusCode: 200 }], zDaten(401, [h.zeile({ faellig_am: vor(30) })]));
	assert.ok(!o.text.includes('@'));
});
