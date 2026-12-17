'use strict';
// IPS Angebotsüberwachung: der gebaute Workflow (workflows/IPS_Angebotsueberwachung.json).
// Teil 1 prüft den Aufbau (Auslöser, Verbindungen, keine Mail wird verschickt, Tabelle je Kunde getrennt, keine echten Daten).
// Teil 2 führt die Code-Nodes mit erfundenen Testdaten so aus, wie n8n sie ausführt.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/ips');

const wf = h.workflow();
const PROP = 'String {00020329-0000-0000-C000-000000000046} Name IPS-Angebot-ID';
const typ = (t) => wf.nodes.filter((n) => n.type === `n8n-nodes-base.${t}`);
const http = typ('httpRequest');
const tabellen = typ('dataTable');
const codes = typ('code');
const ausloeser = ['Neue Mail in Gesendete Elemente', 'Stündlich', 'Bei Einzelaufruf', 'Bei Fehler', 'Wochenbericht', 'Ergebnis-Link'];

// ================================================================ Teil 1: Aufbau
test('Aufbau: Name mit IPS-Präfix', () => {
	assert.equal(wf.name, 'IPS Angebotsüberwachung');
});

test('Aufbau: 59 Nodes, alle Namen eindeutig', () => {
	assert.equal(wf.nodes.length, 59);
	assert.equal(new Set(wf.nodes.map((n) => n.name)).size, wf.nodes.length);
});

test('Aufbau: Zeitzone Europe/Berlin', () => {
	assert.equal(wf.settings.timezone, 'Europe/Berlin');
});

test('Aufbau: genau fünf Auslöser der richtigen Art', () => {
	const t = wf.nodes.filter((n) => /Trigger$|trigger$/.test(n.type)).map((n) => [n.name, n.type]).sort();
	assert.deepEqual(t, [
		['Bei Einzelaufruf', 'n8n-nodes-base.executeWorkflowTrigger'],
		['Bei Fehler', 'n8n-nodes-base.errorTrigger'],
		['Neue Mail in Gesendete Elemente', 'n8n-nodes-base.microsoftOutlookTrigger'],
		['Stündlich', 'n8n-nodes-base.scheduleTrigger'],
		['Wochenbericht', 'n8n-nodes-base.scheduleTrigger'],
	]);
});

test('Aufbau: Ergebnis-Link ist der einzige Webhook (GET/POST, Antwort über eigenen Node)', () => {
	const w = wf.nodes.filter((n) => n.type === 'n8n-nodes-base.webhook');
	assert.deepEqual(w.map((n) => n.name), ['Ergebnis-Link']);
	assert.deepEqual(w[0].parameters.httpMethod, ['GET', 'POST']);
	assert.equal(w[0].parameters.responseMode, 'responseNode');
	assert.equal(w[0].parameters.path, 'ips-ergebnis-kunde');
});

test('Aufbau: Outlook-Auslöser beobachtet nur "Gesendete Elemente", jede Minute', () => {
	const p = h.node(wf, 'Neue Mail in Gesendete Elemente').parameters;
	assert.deepEqual(p.filters.foldersToInclude, ['sentitems']);
	assert.equal(p.pollTimes.item[0].mode, 'everyMinute');
});

test('Aufbau: Zeitplan stündlich um :20 zwischen 6 und 19 Uhr', () => {
	assert.equal(h.node(wf, 'Stündlich').parameters.rule.interval[0].expression, '20 6-19 * * *');
});

test('Aufbau: Einzelaufruf hat die Eingaben aktion, graph_id, angebot_id, jetzt', () => {
	const p = JSON.stringify(h.node(wf, 'Bei Einzelaufruf').parameters);
	for (const f of ['aktion', 'graph_id', 'angebot_id', 'jetzt']) assert.ok(p.includes(`"${f}"`), f);
});

test('Aufbau: "Einzeln bearbeiten" ruft denselben Workflow je Eintrag auf und wartet', () => {
	const p = h.node(wf, 'Einzeln bearbeiten').parameters;
	assert.equal(p.workflowId.value, '={{ $workflow.id }}');
	assert.equal(p.mode, 'each');
	assert.equal(p.options.waitForSubWorkflow, true);
});

test('Aufbau: Weiche "Was ist zu tun?" mit Ausgängen in fester Reihenfolge', () => {
	const r = h.node(wf, 'Was ist zu tun?').parameters.rules.values.map((v) => v.outputKey);
	assert.deepEqual(r, ['einzeln', 'zeitplan', 'erfassen', 'nachfassen', 'fehler', 'bericht', 'ergebnis']);
	const c = wf.connections['Was ist zu tun?'].main.map((x) => x.map((y) => y.node));
	assert.deepEqual(c, [['Einzeln bearbeiten'], ['Fällige Angebote lesen', 'Alte Einträge löschen', 'Postfach prüfen'], ['Gesendete Mail laden'], ['Angebot lesen'], ['Fehlermeldung bauen'], ['Alle Angebote lesen'], ['Angebot für Ergebnis lesen']]);
});

test('Aufbau: Weiche "Antwort gekommen?" → speichern / nachfassen / unzustellbar', () => {
	assert.deepEqual(h.node(wf, 'Antwort gekommen?').parameters.rules.values.map((v) => v.outputKey), ['speichern', 'nachfassen', 'unzustellbar']);
	const c = wf.connections['Antwort gekommen?'].main.map((x) => x.map((y) => y.node));
	assert.deepEqual(c, [['Abschluss (Daten)'], ['Nachfass-Text bauen'], ['Unzustellbar-Meldung bauen']]);
});

test('Aufbau: alle Verbindungen zeigen auf vorhandene Nodes', () => {
	const namen = new Set(wf.nodes.map((n) => n.name));
	for (const [von, v] of Object.entries(wf.connections)) {
		assert.ok(namen.has(von), von);
		for (const ausgang of v.main) for (const z of ausgang) assert.ok(namen.has(z.node), `${von} → ${z.node}`);
	}
});

// Erreichbarkeit: jeder Node (außer Notiz) hängt an einem Auslöser.
const erreichbar = new Set(ausloeser);
for (let geaendert = true; geaendert;) {
	geaendert = false;
	for (const [von, v] of Object.entries(wf.connections)) {
		if (!erreichbar.has(von)) continue;
		for (const ausgang of v.main) for (const z of ausgang) if (!erreichbar.has(z.node)) { erreichbar.add(z.node); geaendert = true; }
	}
}
for (const n of wf.nodes.filter((x) => x.type !== 'n8n-nodes-base.stickyNote')) {
	test(`Aufbau: Node "${n.name}" ist von einem Auslöser aus erreichbar`, () => {
		assert.ok(erreichbar.has(n.name));
	});
}

// Jeder Verweis $('Name') in Code oder Ausdrücken zeigt auf einen vorhandenen Node.
const verweise = [...new Set([...JSON.stringify(wf.nodes).matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]))];
for (const name of verweise) {
	test(`Aufbau: Verweis $('${name}') zeigt auf einen vorhandenen Node`, () => {
		assert.ok(wf.nodes.some((n) => n.name === name));
	});
}

// Grundregel: Es wird nie eine Mail verschickt, nur Entwürfe angelegt.
for (const n of http) {
	test(`Sicherheit: "${n.name}" verschickt keine Mail`, () => {
		const url = String(n.parameters.url);
		assert.ok(!/\/(send|sendMail|reply|replyAll|forward)(\b|\?|$)/i.test(url), url);
		assert.ok(!/sendMail/i.test(JSON.stringify(n.parameters)), 'sendMail im Node');
	});
}

test('Sicherheit: kein Outlook-Node außer dem Auslöser (kein "Mail senden")', () => {
	assert.deepEqual(wf.nodes.filter((n) => n.type === 'n8n-nodes-base.microsoftOutlook'), []);
});

test('Sicherheit: kein Node für E-Mail-Versand (SMTP, Gmail, Send Email)', () => {
	assert.deepEqual(wf.nodes.filter((n) => /emailSend|gmail|smtp|sendGrid|mailgun/i.test(n.type)), []);
});

test('Sicherheit: der Entwurf wird per createReply angelegt (Entwurf im Mailverlauf)', () => {
	assert.ok(h.node(wf, 'Nachfass-Antwort anlegen').parameters.url.endsWith('/createReply'));
	assert.equal(h.node(wf, 'Nachfass-Antwort anlegen').parameters.method, 'POST');
});

test('Sicherheit: kein Node löscht Mails (DELETE nur in der eigenen Tabelle)', () => {
	assert.deepEqual(http.filter((n) => n.parameters.method === 'DELETE').map((n) => n.name), []);
});

for (const n of http) {
	test(`Graph: "${n.name}" geht nur an graph.microsoft.com mit hinterlegtem Zugang`, () => {
		assert.ok(String(n.parameters.url).startsWith('=https://graph.microsoft.com/v1.0/'), n.parameters.url);
		assert.equal(n.parameters.authentication, 'predefinedCredentialType');
		const erwartet = n.name.startsWith('Teams') ? 'microsoftTeamsOAuth2Api' : 'microsoftOutlookOAuth2Api';
		assert.equal(n.parameters.nodeCredentialType, erwartet);
	});
}

test('Graph: Teams-Meldung geht an einen Kanal (nicht an eine Person)', () => {
	assert.ok(/\/teams\/.+\/channels\/.+\/messages$/.test(h.node(wf, 'Teams-Meldung senden').parameters.url));
});

for (const n of tabellen) {
	test(`Tabelle: "${n.name}" nutzt ips_angebote (per Name)`, () => {
		assert.deepEqual(n.parameters.dataTableId, { __rl: true, mode: 'name', value: 'ips_angebote' });
	});
}

for (const n of tabellen.filter((x) => ['get', 'deleteRows'].includes(x.parameters.operation))) {
	test(`Tabelle: "${n.name}" filtert nach kunde_id (Kunden bleiben getrennt)`, () => {
		const k = n.parameters.filters.conditions.find((c) => c.keyName === 'kunde_id');
		assert.ok(k, 'kein kunde_id-Filter');
		assert.equal(k.condition, 'eq');
		assert.ok(k.keyValue.includes('cfg.kunde_id'));
		assert.equal(n.parameters.matchType, 'allConditions');
	});
}

// Ausnahme: Ergebnis (gewonnen/verloren) und Link-Hashes dürfen auch abgeschlossene Angebote ändern (je Kunde und Zeile).
for (const n of tabellen.filter((x) => x.parameters.operation === 'update' && !['Ergebnis speichern', 'Ergebnis-Links speichern'].includes(x.name))) {
	test(`Tabelle: "${n.name}" ändert nur die eine Zeile und nur solange sie offen ist`, () => {
		const c = n.parameters.filters.conditions.map((x) => [x.keyName, x.condition, x.keyValue]);
		assert.deepEqual(c, [['id', 'eq', "={{ $('Angebot lesen').first().json.id }}"], ['status', 'eq', 'offen']]);
		assert.equal(n.parameters.matchType, 'allConditions');
	});
}

test('Tabelle: Aufräumen löscht nur abgelaufene Einträge (loeschen_ab < jetzt)', () => {
	const c = h.node(wf, 'Alte Einträge löschen').parameters.filters.conditions.find((x) => x.keyName === 'loeschen_ab');
	assert.equal(c.condition, 'lt');
});

test('Tabelle: fällige Angebote = offen und faellig_am ≤ jetzt', () => {
	const c = h.node(wf, 'Fällige Angebote lesen').parameters.filters.conditions.map((x) => [x.keyName, x.condition]);
	assert.deepEqual(c, [['kunde_id', 'eq'], ['status', 'eq'], ['faellig_am', 'lte']]);
});

test('Datenschutz: keine echten Postfach-, Team- oder Kanal-Kennungen im Repo-Workflow', () => {
	const s = JSON.stringify(h.node(wf, 'Einstellungen').parameters.jsCode.split('// ===== Ende Kunden-Einstellungen')[0]);
	for (const p of ['<Kundenname>', '<kunde>', '<postfach@ihre-domain.de>', '<team-id>', '<kanal-id>', '<chat-id>']) assert.ok(s.includes(p), p);
	assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s), 'GUID im Kunden-Block');
	assert.ok(!/19:[0-9a-f]{20,}@thread/i.test(s), 'Kanal-ID im Kunden-Block');
});

test('Datenschutz: keine Zugangsdaten im Workflow (Credentials werden in n8n gewählt)', () => {
	const s = JSON.stringify(wf);
	assert.ok(!/"credentials"\s*:\s*\{\s*"[^"]+"\s*:\s*\{\s*"id"/.test(s));
	assert.ok(!/(client_secret|password|api[_-]?key|bearer\s+[a-z0-9])/i.test(s));
});

test('Datenschutz: keine echten E-Mail-Adressen außer Platzhaltern und Testdomains', () => {
	const adressen = [...JSON.stringify(wf).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]);
	for (const x of adressen) assert.ok(/@(ihre-domain\.de|example\.(invalid|com|org))$/.test(x), x);
});

test('Code: alle Code-Nodes sind JavaScript, einmal für alle Einträge', () => {
	for (const n of codes) {
		assert.equal(n.parameters.language, 'javaScript', n.name);
		assert.equal(n.parameters.mode, 'runOnceForAllItems', n.name);
	}
});

test('Code: Logik-Module sind eingebettet (kein require von Projektdateien)', () => {
	for (const n of codes) assert.ok(!/require\(['"]\.\.?\//.test(n.parameters.jsCode), n.name);
});

test('Code: die eigene Kennung für Nachfass-Entwürfe ist überall dieselbe', () => {
	const s = JSON.stringify(wf);
	assert.ok(s.includes('IPS-Angebot-ID'));
	assert.ok(!s.includes('EPA-Freigabe-ID'), 'Kennung des großen Agenten darf nicht vorkommen');
});

// ================================================================ Teil 2: Code-Nodes ausführen
// ---------------------------------------------------------------- Einstellungen
test('Einstellungen: unausgefüllte Vorlage bricht mit klarer Meldung ab', async () => {
	await assert.rejects(h.code(wf, 'Einstellungen', []), /Einstellungen unvollständig: kunde_name, kunde_id, postfach, teams\.team_id, teams\.channel_id, telegram_chat_id/);
});

test('Einstellungen: Zeitplan-Lauf → weg "zeitplan"', async () => {
	const [o] = await h.einstellungen(wf);
	assert.equal(o.weg, 'zeitplan');
	assert.ok(Number.isFinite(new Date(o.jetzt).getTime()));
});

test('Einstellungen: Postfach wird klein geschrieben, Nachfassen eingeschaltet, kein KI-Hinweis', async () => {
	const [o] = await h.einstellungen(wf);
	assert.equal(o.cfg.postfach, 'angebote@firma.de');
	assert.deepEqual(o.cfg.angebote, { aktiv: true, tage: 3, anzahl: 1 });
	assert.equal(o.cfg.ki_hinweistext, '');
});

test('Einstellungen: Einzelaufruf "nachfassen" → weg "nachfassen" mit angebot_id', async () => {
	const e = { aktion: 'nachfassen', graph_id: '', angebot_id: 'A-1', jetzt: '2026-12-17T10:00:00Z' };
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': e }, input: [e] });
	assert.equal(o.weg, 'nachfassen');
	assert.equal(o.angebot_id, 'A-1');
	assert.equal(o.jetzt, '2026-12-17T10:00:00.000Z');
});

test('Einstellungen: Einzelaufruf "erfassen" → weg "erfassen" mit graph_id', async () => {
	const e = { aktion: 'erfassen', graph_id: 'G-1', angebot_id: '', jetzt: '' };
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': e }, input: [e] });
	assert.equal(o.weg, 'erfassen');
	assert.equal(o.graph_id, 'G-1');
});

test('Einstellungen: unbekannte Aktion wird wie "erfassen" behandelt', async () => {
	const e = { aktion: 'loeschen', graph_id: 'G-1' };
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': e }, input: [e] });
	assert.equal(o.weg, 'erfassen');
});

test('Einstellungen: ungültiges "jetzt" beim Einzelaufruf → aktuelle Zeit', async () => {
	const vorher = Date.now();
	const e = { aktion: 'nachfassen', angebot_id: 'A-1', jetzt: 'gestern' };
	const [o] = await h.einstellungen(wf, { daten: { 'Bei Einzelaufruf': e }, input: [e] });
	assert.ok(new Date(o.jetzt).getTime() >= vorher - 1000);
});

test('Einstellungen: neue gesendete Mails → je Mail ein Einzelaufruf "erfassen"', async () => {
	const items = [{ id: 'G-1' }, { id: 'G-2' }, { receivedDateTime: 'ohne id' }];
	const o = await h.einstellungen(wf, { daten: { 'Neue Mail in Gesendete Elemente': items }, input: items });
	assert.deepEqual(o.map((x) => [x.weg, x.aktion, x.graph_id]), [['einzeln', 'erfassen', 'G-1'], ['einzeln', 'erfassen', 'G-2']]);
});

const FALSCH = [
	['kunde_name leer', { kunde_name: '' }, 'kunde_name'],
	['kunde_name fehlt', { kunde_name: undefined }, 'kunde_name'],
	['kunde_name nur Leerzeichen', { kunde_name: '   ' }, 'kunde_name'],
	['kunde_name ist noch der Platzhalter', { kunde_name: '<Kundenname>' }, 'kunde_name'],
	['kunde_name zu lang', { kunde_name: 'x'.repeat(81) }, 'kunde_name'],
	['kunde_id leer', { kunde_id: '' }, 'kunde_id'],
	['kunde_id zu kurz', { kunde_id: 'a' }, 'kunde_id'],
	['kunde_id mit Leerzeichen', { kunde_id: 'mueller logistik' }, 'kunde_id'],
	['Postfach ohne @', { postfach: 'angebote.firma.de' }, 'postfach'],
	['Postfach ohne Domain-Endung', { postfach: 'a@b' }, 'postfach'],
	['Postfach-Platzhalter', { postfach: '<postfach@ihre-domain.de>' }, 'postfach'],
	['tage 0', { tage: 0 }, 'tage'],
	['tage 31', { tage: 31 }, 'tage'],
	['tage 2,5', { tage: 2.5 }, 'tage'],
	['tage als Text', { tage: '3' }, 'tage'],
	['anzahl 0', { anzahl: 0 }, 'anzahl'],
	['anzahl 4', { anzahl: 4 }, 'anzahl'],
	['Team-ID ungültig', { teams: { team_id: 'abc', channel_id: '19:x@thread.tacv2' } }, 'teams.team_id'],
	['Kanal-ID ungültig', { teams: { team_id: '00000000-1111-2222-3333-444444444444', channel_id: '20:x@thread.tacv2' } }, 'teams.channel_id'],
	['Teams fehlt', { teams: undefined }, 'teams.team_id'],
	['Kategorie "offen" ohne Namen', { kategorien: { offen: { name: '' }, nachgefasst: { name: 'N' }, beantwortet: { name: 'B' } } }, 'kategorien.offen'],
	['Kategorie "nachgefasst" fehlt', { kategorien: { offen: { name: 'O' }, beantwortet: { name: 'B' } } }, 'kategorien.nachgefasst'],
	['Kategorie "beantwortet" nur Leerzeichen', { kategorien: { offen: { name: 'O' }, nachgefasst: { name: 'N' }, beantwortet: { name: '  ' } } }, 'kategorien.beantwortet'],
];
for (const [name, aenderung, feld] of FALSCH) {
	test(`Einstellungen: ${name} → Abbruch mit "${feld}"`, async () => {
		const werte = { ...h.EINSTELLUNGEN, ...aenderung };
		await assert.rejects(h.einstellungen(wf, { werte }), (e) => e.message.startsWith('Einstellungen unvollständig') && e.message.includes(feld));
	});
}

for (const [name, aenderung] of [['tage 1', { tage: 1 }], ['tage 30', { tage: 30 }], ['anzahl 3', { anzahl: 3 }], ['Kürzel mit Bindestrich und Unterstrich', { kunde_id: 'mueller_logistik-2' }]]) {
	test(`Einstellungen: Grenzwert ${name} ist erlaubt`, async () => {
		const [o] = await h.einstellungen(wf, { werte: { ...h.EINSTELLUNGEN, ...aenderung } });
		assert.equal(o.weg, 'zeitplan');
	});
}

// ---------------------------------------------------------------- Fällige aufteilen
test('Fällige aufteilen: je fälliges Angebot ein Einzelaufruf "nachfassen"', async () => {
	const o = await h.code(wf, 'Fällige aufteilen', [h.zeile({ id: 1, angebot_id: 'A-1' }), h.zeile({ id: 2, angebot_id: 'A-2' })], { Einstellungen: h.einst() });
	assert.deepEqual(o.map((x) => [x.aktion, x.angebot_id, x.graph_id]), [['nachfassen', 'A-1', ''], ['nachfassen', 'A-2', '']]);
	assert.ok(o.every((x) => x.jetzt === h.einst().jetzt));
});

test('Fällige aufteilen: älteste Fälligkeit zuerst', async () => {
	const o = await h.code(wf, 'Fällige aufteilen', [h.zeile({ id: 1, angebot_id: 'A-spaet', faellig_am: '2026-12-17T09:00:00Z' }), h.zeile({ id: 2, angebot_id: 'A-frueh', faellig_am: '2026-12-15T09:00:00Z' })], { Einstellungen: h.einst() });
	assert.deepEqual(o.map((x) => x.angebot_id), ['A-frueh', 'A-spaet']);
});

test('Fällige aufteilen: höchstens 50 je Lauf', async () => {
	const zeilen = Array.from({ length: 80 }, (_, i) => h.zeile({ id: i, angebot_id: `A-${i}` }));
	assert.equal((await h.code(wf, 'Fällige aufteilen', zeilen, { Einstellungen: h.einst() })).length, 50);
});

test('Fällige aufteilen: leere Tabelle (leerer Eintrag) → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Fällige aufteilen', [{}], { Einstellungen: h.einst() }), []);
});

test('Fällige aufteilen: Zeilen ohne angebot_id werden übersprungen', async () => {
	assert.deepEqual(await h.code(wf, 'Fällige aufteilen', [h.zeile({ angebot_id: '' })], { Einstellungen: h.einst() }), []);
});

// ---------------------------------------------------------------- Angebot prüfen
const MAIL = {
	id: 'G-1', conversationId: 'conv-1', internetMessageId: '<angebot-1@firma.de>', subject: 'Angebot Transport', sentDateTime: '2026-12-14T09:00:00Z', isDraft: false,
	toRecipients: [{ emailAddress: { address: 'max@example.com', name: 'Max Muster' } }], ccRecipients: [], uniqueBody: { content: 'Unser Angebot: 450 € netto' },
};
const pruefDaten = (mail = MAIL, anhaenge = { value: [] }) => ({ Einstellungen: h.einst(), 'Gesendete Mail laden': mail, 'Anhänge auflisten': anhaenge });

test('Angebot prüfen: Angebot an Externen → neue Zeile für ips_angebote', async () => {
	const [z] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten());
	assert.equal(z.kunde_id, 'test-kunde');
	assert.equal(z.status, 'offen');
	assert.match(z.angebot_id, /^A-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	assert.equal(z.faellig_am, '2026-12-17T09:00:00.000Z');
});

test('Angebot prüfen: jede Erfassung bekommt eine neue angebot_id', async () => {
	const [a] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten());
	const [b] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten());
	assert.notEqual(a.angebot_id, b.angebot_id);
});

test('Angebot prüfen: keine Angebots-Mail → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten({ ...MAIL, subject: 'Termin', uniqueBody: { content: 'Bis morgen' } })), []);
});

test('Angebot prüfen: schon gemerkt im selben Verlauf → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [h.zeile()], pruefDaten()), []);
});

test('Angebot prüfen: eigener gesendeter Nachfass-Entwurf → nichts', async () => {
	const mail = { ...MAIL, singleValueExtendedProperties: [{ id: PROP, value: 'A-1' }] };
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail)), []);
});

test('Angebot prüfen: nur an Kollegen → nichts', async () => {
	const mail = { ...MAIL, toRecipients: [{ emailAddress: { address: 'kollege@firma.de' } }] };
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail)), []);
});

test('Angebot prüfen: Anhangliste nicht lesbar (Fehlerausgabe) → Text entscheidet trotzdem', async () => {
	const [z] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(MAIL, { error: { message: 'x' } }));
	assert.equal(z.status, 'offen');
});

test('Angebot prüfen: Angebots-Anhang ohne Betrag im Text → gemerkt', async () => {
	const mail = { ...MAIL, subject: 'Unterlagen', uniqueBody: { content: 'Anbei.' } };
	const [z] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail, { value: [{ name: 'Angebot_7.pdf' }] }));
	assert.equal(z.status, 'offen');
});

// ---------------------------------------------------------------- Antwortsuche vorbereiten
test('Antwortsuche: Filter für Mailverlauf und Empfänger-Antworten seit dem Versand', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile()]);
	assert.equal(o.filter_verlauf, "conversationId eq 'conv-1'");
	assert.equal(o.filter_absender, "receivedDateTime ge 2026-12-14T09:00:00.000Z and (from/emailAddress/address eq 'max@example.com' or from/emailAddress/address eq 'einkauf@example.com')");
});

test('Antwortsuche: Hochkomma in der Verlauf-Kennung wird für den Filter verdoppelt', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ conversation_id: "abc'def" })]);
	assert.equal(o.filter_verlauf, "conversationId eq 'abc''def'");
});

test('Antwortsuche: Adressen mit Hochkomma werden nicht in den Filter übernommen', async () => {
	const z = h.zeile({ empfaenger: JSON.stringify({ an: [{ adresse: "o'brien@example.ie" }, { adresse: 'max@example.com' }], cc: [] }) });
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [z]);
	assert.ok(!o.filter_absender.includes('brien'));
	assert.ok(o.filter_absender.includes('max@example.com'));
});

test('Antwortsuche: höchstens 10 Absender im Filter', async () => {
	const an = Array.from({ length: 15 }, (_, i) => ({ adresse: `p${i}@example.com` }));
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ empfaenger: JSON.stringify({ an, cc: [] }) })]);
	assert.equal((o.filter_absender.match(/from\/emailAddress\/address eq/g) || []).length, 10);
});

test('Antwortsuche: ohne Empfänger → Filter, der nichts findet', async () => {
	const [o] = await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ empfaenger: '' })]);
	assert.ok(o.filter_absender.includes("niemand@example.invalid"));
});

test('Antwortsuche: Angebot nicht mehr offen → Lauf endet', async () => {
	assert.deepEqual(await h.code(wf, 'Antwortsuche vorbereiten', [h.zeile({ status: 'beantwortet' })]), []);
});

test('Antwortsuche: Angebot nicht gefunden (leerer Eintrag) → Lauf endet', async () => {
	assert.deepEqual(await h.code(wf, 'Antwortsuche vorbereiten', [{}]), []);
});

// ---------------------------------------------------------------- Entscheiden
const entscheidDaten = (verlauf, extra = {}) => ({ Einstellungen: h.einst('2026-12-17T10:00:00.000Z'), 'Angebot lesen': h.zeile(), 'Verlauf lesen': verlauf, ...extra });

test('Entscheiden: Kunde hat geantwortet → abschließen, Status beantwortet, Löschen nach 30 Tagen', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('max@example.com', '2026-12-15T08:00:00Z')])));
	assert.equal(o.weg, 'speichern');
	assert.equal(o.kategorie, 'beantwortet');
	assert.equal(o.aenderung.status, 'beantwortet');
	assert.equal(o.aenderung.erledigt_am, '2026-12-17T10:00:00.000Z');
	assert.equal(o.aenderung.loeschen_ab, '2027-01-16T10:00:00.000Z');
});

test('Entscheiden: Antwort kommt über die Empfänger-Suche (anderer Verlauf) → abschließen', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([h.mailVon('einkauf@example.com', '2026-12-16T08:00:00Z')])], entscheidDaten(h.graphAntwort([])));
	assert.equal(o.weg, 'speichern');
});

test('Entscheiden: keine Antwort und fällig → nachfassen Runde 1', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([])));
	assert.deepEqual(o, { weg: 'nachfassen', grund: 'faellig', nr: 1 });
});

test('Entscheiden: zweite Runde zählt weiter', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([]), { 'Angebot lesen': h.zeile({ nachfass_nr: 1 }) }));
	assert.equal(o.nr, 2);
});

test('Entscheiden: eigene Mail (Exchange-Adresse ohne @) zählt nicht als Antwort', async () => {
	const eigen = h.mailVon('/O=EXCHANGELABS/OU=EXCHANGE/CN=RECIPIENTS/CN=ANGEBOTE', '2026-12-15T08:00:00Z');
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([eigen])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: eigene Mail mit Postfach-Adresse zählt nicht als Antwort', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('Angebote@Firma.de', '2026-12-15T08:00:00Z')])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: Verlauf nicht lesbar → lieber nichts tun (nächster Lauf versucht es)', async () => {
	assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten({ statusCode: 503, body: {} })), []);
});

test('Entscheiden: Verlauf-Antwort ohne Liste → nichts tun', async () => {
	assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten({ statusCode: 200, body: { error: 'x' } })), []);
});

test('Entscheiden: Empfänger-Suche fehlgeschlagen, Verlauf lesbar → Entscheidung nach Verlauf', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [{ statusCode: 400, body: { error: {} } }], entscheidDaten(h.graphAntwort([])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: noch nicht fällig und keine Antwort → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([]), { Einstellungen: h.einst('2026-12-16T10:00:00.000Z') })), []);
});

test('Entscheiden: Entwürfe im Verlauf zählen nicht als Antwort', async () => {
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { isDraft: true })])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: eigene Aufbewahrungsfrist wird verwendet', async () => {
	const werte = { ...h.EINSTELLUNGEN, aufbewahrung_tage: 7 };
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([h.mailVon('max@example.com', '2026-12-15T08:00:00Z')]), { Einstellungen: h.einst('2026-12-17T10:00:00.000Z', werte) }));
	assert.equal(o.aenderung.loeschen_ab, '2026-12-24T10:00:00.000Z');
});

test('Abschluss (Daten): gibt genau die Änderung aus "Entscheiden" weiter', async () => {
	const aenderung = { status: 'beantwortet', grund: 'antwort', erledigt_am: 'x', loeschen_ab: 'y' };
	assert.deepEqual(await h.code(wf, 'Abschluss (Daten)', [{}], { Entscheiden: { weg: 'abschliessen', aenderung } }), [aenderung]);
});

// ---------------------------------------------------------------- Nachfass-Text bauen
const textDaten = (zeile = h.zeile(), nr = 1, werte) => ({ Einstellungen: h.einst(undefined, werte), 'Angebot lesen': zeile, Entscheiden: { nr } });

test('Nachfass-Text bauen: An und Cc wie beim Angebot, Text mit Anrede', async () => {
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten());
	assert.deepEqual(o.an, [{ emailAddress: { address: 'max@example.com' } }]);
	assert.deepEqual(o.cc, [{ emailAddress: { address: 'einkauf@example.com' } }]);
	assert.ok(o.html.includes('Guten Tag Max Muster,'));
});

test('Nachfass-Text bauen: nur Cc vorhanden → Cc wird zu An', async () => {
	const z = h.zeile({ empfaenger: JSON.stringify({ an: [], cc: [{ adresse: 'einkauf@example.com', name: '' }] }) });
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(z));
	assert.deepEqual(o.an, [{ emailAddress: { address: 'einkauf@example.com' } }]);
	assert.deepEqual(o.cc, []);
	assert.ok(o.html.includes('Guten Tag,'));
});

test('Nachfass-Text bauen: ohne gültige Empfänger → Fehler (kein Entwurf ins Leere)', async () => {
	await assert.rejects(h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(h.zeile({ empfaenger: '' }))), /Keine Empfänger/);
});

test('Nachfass-Text bauen: Adressen ohne Domain-Endung werden verworfen', async () => {
	const z = h.zeile({ empfaenger: JSON.stringify({ an: [{ adresse: 'x@localhost' }, { adresse: 'max@example.com' }], cc: [] }) });
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(z));
	assert.deepEqual(o.an.map((x) => x.emailAddress.address), ['max@example.com']);
});

test('Nachfass-Text bauen: zweite Runde nutzt den "noch einmal"-Text', async () => {
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(h.zeile(), 2));
	assert.ok(o.html.includes('noch einmal'));
});

test('Nachfass-Text bauen: Anrede "Du" aus den Einstellungen', async () => {
	const [o] = await h.code(wf, 'Nachfass-Text bauen', [{}], textDaten(h.zeile(), 1, { ...h.EINSTELLUNGEN, anrede_stil: 'Du' }));
	assert.ok(o.html.includes('Hallo Max Muster,'));
});

// ---------------------------------------------------------------- Ausdrücke beim Entwurf
function ausdruck(nodeName, feld, daten, json = {}) {
	const s = h.node(wf, nodeName).parameters[feld];
	const m = /^=\{\{([\s\S]*)\}\}$/.exec(s);
	const $ = (n) => ({ first: () => ({ json: daten[n] }) });
	return new Function('$', '$json', `return (${m[1]});`)($, json);
}
const befuellDaten = (subject) => ({ 'Nachfass-Text bauen': { an: [{ emailAddress: { address: 'max@example.com' } }], cc: [], html: '<div>x</div>' }, 'Angebot lesen': h.zeile(), 'Angebot-Mail suchen': { value: [{ id: 'G-1', subject }] } });

test('Entwurf befüllen: Empfänger, Text und eigene Kennung werden gesetzt', () => {
	const b = JSON.parse(ausdruck('Nachfass-Entwurf befüllen', 'jsonBody', befuellDaten('Angebot Transport')));
	assert.deepEqual(b.toRecipients, [{ emailAddress: { address: 'max@example.com' } }]);
	assert.deepEqual(b.body, { contentType: 'HTML', content: '<div>x</div>' });
	assert.deepEqual(b.singleValueExtendedProperties, [{ id: PROP, value: h.zeile().angebot_id }]);
});

test('Entwurf befüllen: Betreff des Angebots bleibt (kein eigener Betreff)', () => {
	const b = JSON.parse(ausdruck('Nachfass-Entwurf befüllen', 'jsonBody', befuellDaten('Angebot Transport')));
	assert.equal(b.subject, undefined);
});

test('Entwurf befüllen: Angebot ohne Betreff → "RE: Unser Angebot"', () => {
	for (const subject of ['', '   ', undefined]) {
		const b = JSON.parse(ausdruck('Nachfass-Entwurf befüllen', 'jsonBody', befuellDaten(subject)));
		assert.equal(b.subject, 'RE: Unser Angebot');
	}
});

test('Angebot-Mail suchen: Hochkomma in der Message-ID wird verdoppelt', () => {
	const s = h.node(wf, 'Angebot-Mail suchen').parameters.queryParameters.parameters.find((p) => p.name === '$filter').value;
	const inner = /\{\{([\s\S]*)\}\}/.exec(s)[1];
	const $ = () => ({ first: () => ({ json: { angebot_message_id: "<a'b@firma.de>" } }) });
	assert.equal(new Function('$', `return (${inner});`)($), "<a''b@firma.de>");
});

// ---------------------------------------------------------------- Meldung bauen
const meldDaten = () => ({ Einstellungen: h.einst('2026-12-17T09:00:00.000Z'), 'Angebot lesen': h.zeile() });
const ENTWURF_ID = 'AAMkAGI2THVSAAA=AbCdEf-123_xyz+/0987654321';

test('Meldung bauen: Teams-Nachricht mit Adaptive Card als Anhang', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: ENTWURF_ID }], meldDaten());
	assert.equal(o.payload.body.content, '<attachment id="karte1"></attachment>');
	assert.equal(o.payload.attachments[0].id, 'karte1');
	assert.equal(o.payload.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
	const k = JSON.parse(o.payload.attachments[0].content);
	assert.equal(k.body[0].text, 'Angebot unbeantwortet - Follow Up bereit zum Verschicken');
});

test('Meldung bauen: Team und Kanal aus den Einstellungen', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: ENTWURF_ID }], meldDaten());
	assert.equal(o.team_id, h.EINSTELLUNGEN.teams.team_id);
	assert.equal(o.channel_id, h.EINSTELLUNGEN.teams.channel_id);
});

test('Meldung bauen: Entwurf-ID wird weitergereicht, Knöpfe enthalten sie', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: ENTWURF_ID }], meldDaten());
	assert.equal(o.entwurf_id, ENTWURF_ID);
	assert.equal(JSON.parse(o.payload.attachments[0].content).actions.length, 2);
});

test('Meldung bauen: Entwurf nicht angelegt (keine ID) → Karte ohne Knöpfe', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{}], meldDaten());
	assert.equal(o.entwurf_id, '');
	assert.equal(JSON.parse(o.payload.attachments[0].content).actions, undefined);
});

test('Meldung bauen: Tage seit Versand richtig (3 Tage)', async () => {
	const [o] = await h.code(wf, 'Meldung bauen', [{ id: ENTWURF_ID }], meldDaten());
	assert.ok(JSON.parse(o.payload.attachments[0].content).body[1].text.includes('seit 3 Tagen'));
});

// ---------------------------------------------------------------- Fortschreiben (Daten)
const fortDaten = (werte) => ({ Einstellungen: h.einst('2026-12-17T09:00:00.000Z', werte), 'Angebot lesen': h.zeile(), 'Meldung bauen': { entwurf_id: 'E-1' } });

test('Fortschreiben: Teams ok, 1 Runde → nachgefasst, Abschluss, kein Grund', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], fortDaten());
	assert.equal(o.status, 'nachgefasst');
	assert.equal(o.nachfass_nr, 1);
	assert.equal(o.entwurf_id, 'E-1');
	assert.equal(o.grund, '');
	assert.equal(o.loeschen_ab, '2027-01-16T09:00:00.000Z');
});

test('Fortschreiben: Teams fehlgeschlagen → Grund vermerkt, Runde zählt trotzdem', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 403 }], fortDaten());
	assert.equal(o.grund, 'teams_fehlgeschlagen');
	assert.equal(o.nachfass_nr, 1);
});

test('Fortschreiben: Teams ohne Antwort (leer) → Grund vermerkt', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{}], fortDaten());
	assert.equal(o.grund, 'teams_fehlgeschlagen');
});

test('Fortschreiben: 2 Runden eingestellt → bleibt offen mit neuer Fälligkeit', async () => {
	const [o] = await h.code(wf, 'Fortschreiben (Daten)', [{ statusCode: 201 }], fortDaten({ ...h.EINSTELLUNGEN, anzahl: 2 }));
	assert.equal(o.status, 'offen');
	assert.equal(o.faellig_am, '2026-12-20T09:00:00.000Z');
});

// ---------------------------------------------------------------- Kategorie bestimmen / berechnen
const katDaten = (extra) => ({ Einstellungen: h.einst(), ...extra });

test('Kategorie: nach dem Merken → "Angebot offen" (gelb) an der Angebots-Mail', async () => {
	const [o] = await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot merken': {}, 'Angebot prüfen': { angebot_message_id: '<m1@firma.de>' } }));
	assert.deepEqual(o, { name: 'Angebot offen', farbe: 'preset3', alle: ['Angebot offen', 'Angebot nachgefasst', 'Angebot beantwortet'], internet_message_id: '<m1@firma.de>' });
});

test('Kategorie: nach dem Nachfassen → "Angebot nachgefasst" (orange)', async () => {
	const [o] = await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot fortschreiben': {}, 'Angebot lesen': h.zeile() }));
	assert.equal(o.name, 'Angebot nachgefasst');
	assert.equal(o.farbe, 'preset1');
	assert.equal(o.internet_message_id, '<angebot-1@firma.de>');
});

test('Kategorie: nach einer Antwort → "Angebot beantwortet" (grün)', async () => {
	const [o] = await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot abschließen': {}, 'Angebot lesen': h.zeile(), Entscheiden: { kategorie: 'beantwortet' } }));
	assert.equal(o.name, 'Angebot beantwortet');
	assert.equal(o.farbe, 'preset4');
});

test('Kategorie: kein passender Schritt gelaufen → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({})), []);
});

test('Kategorie: Angebots-Mail ohne Message-ID → nichts', async () => {
	assert.deepEqual(await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot fortschreiben': {}, 'Angebot lesen': h.zeile({ angebot_message_id: '' }) })), []);
});

test('Kategorie: ohne Farbe in den Einstellungen → Standardfarbe', async () => {
	const werte = { ...h.EINSTELLUNGEN, kategorien: { offen: { name: 'O' }, nachgefasst: { name: 'N' }, beantwortet: { name: 'B' } } };
	const [o] = await h.code(wf, 'Kategorie bestimmen', [{}], { Einstellungen: h.einst(undefined, werte), 'Angebot merken': {}, 'Angebot prüfen': { angebot_message_id: '<m@firma.de>' } });
	assert.equal(o.farbe, 'preset7');
});

const KAT = { name: 'Angebot nachgefasst', alle: ['Angebot offen', 'Angebot nachgefasst', 'Angebot beantwortet'] };

test('Kategorien berechnen: alte Angebots-Kategorie wird ersetzt, eigene Kategorien bleiben', async () => {
	const o = await h.code(wf, 'Kategorien berechnen', [h.graphAntwort([{ id: 'G-1', categories: ['Wichtig', 'Angebot offen'] }])], { 'Kategorie bestimmen': KAT });
	assert.deepEqual(o, [{ graph_id: 'G-1', categories: ['Wichtig', 'Angebot nachgefasst'] }]);
});

test('Kategorien berechnen: Kategorie wird nicht doppelt gesetzt', async () => {
	const o = await h.code(wf, 'Kategorien berechnen', [h.graphAntwort([{ id: 'G-1', categories: ['Angebot nachgefasst'] }])], { 'Kategorie bestimmen': KAT });
	assert.deepEqual(o[0].categories, ['Angebot nachgefasst']);
});

test('Kategorien berechnen: Mail ohne Kategorien bekommt genau eine', async () => {
	const o = await h.code(wf, 'Kategorien berechnen', [h.graphAntwort([{ id: 'G-1' }])], { 'Kategorie bestimmen': KAT });
	assert.deepEqual(o[0].categories, ['Angebot nachgefasst']);
});

test('Kategorien berechnen: Suche fehlgeschlagen → nichts setzen', async () => {
	assert.deepEqual(await h.code(wf, 'Kategorien berechnen', [{ statusCode: 404, body: {} }], { 'Kategorie bestimmen': KAT }), []);
});

test('Kategorien berechnen: zwei Treffer (z. B. Kopie) → beide bekommen die Kategorie', async () => {
	const o = await h.code(wf, 'Kategorien berechnen', [h.graphAntwort([{ id: 'G-1', categories: [] }, { id: 'G-2', categories: ['Angebot offen'] }])], { 'Kategorie bestimmen': KAT });
	assert.deepEqual(o.map((x) => x.graph_id), ['G-1', 'G-2']);
});

test('Angebot prüfen: nutzt die erweiterte Erkennung (Euro-Paletten-Rückfrage wird nicht gemerkt)', async () => {
	const mail = { ...MAIL, subject: 'AW: Anfrage', uniqueBody: { content: 'Für ein Angebot benötigen wir noch die Maße der 4 Euro-Paletten.' } };
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail)), []);
});

test('Angebot prüfen: Rechnung an Externen wird nicht gemerkt', async () => {
	const mail = { ...MAIL, subject: 'Rechnung 4711', uniqueBody: { content: 'Rechnung: 450 € netto' } };
	assert.deepEqual(await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail)), []);
});

test('Angebot prüfen: "Transportangebot 1.200,- €" wird gemerkt', async () => {
	const mail = { ...MAIL, subject: 'Ihre Anfrage', uniqueBody: { content: 'Transportangebot: 1.200,- € netto' } };
	const [z] = await h.code(wf, 'Angebot prüfen', [{}], pruefDaten(mail));
	assert.equal(z.status, 'offen');
});

// ---------------------------------------------------------------- Logik-Korrekturen im Workflow
const r = (address) => ({ emailAddress: { address } });

test('Verlauf lesen: holt Betreff, Textanfang und Empfänger (für Abwesenheit, Unzustellbar, eigene Mails)', () => {
	const sel = h.node(wf, 'Verlauf lesen').parameters.queryParameters.parameters.find((p) => p.name === '$select').value;
	for (const f of ['from', 'receivedDateTime', 'sentDateTime', 'isDraft', 'subject', 'bodyPreview', 'toRecipients', 'ccRecipients']) assert.ok(sel.split(',').includes(f), f);
});

test('Empfänger-Antworten lesen: holt Betreff und Textanfang', () => {
	const sel = h.node(wf, 'Empfänger-Antworten lesen').parameters.queryParameters.parameters.find((p) => p.name === '$select').value;
	for (const f of ['subject', 'bodyPreview']) assert.ok(sel.split(',').includes(f), f);
});

test('Entscheiden: Abwesenheitsnotiz des Kunden → trotzdem nachfassen', async () => {
	const auto = h.mailVon('max@example.com', '2026-12-15T08:00:00Z', { subject: 'Automatische Antwort: Angebot Transport' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([auto])], entscheidDaten(h.graphAntwort([auto])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: Unzustellbar-Meldung → melden, beenden, nicht nachfassen', async () => {
	const ndr = h.mailVon('postmaster@example.com', '2026-12-14T09:05:00Z', { subject: 'Unzustellbar: Angebot Transport' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([ndr])));
	assert.equal(o.weg, 'unzustellbar');
	assert.equal(o.kategorie, null);
	assert.equal(o.aenderung.status, 'beendet');
	assert.equal(o.aenderung.grund, 'unzustellbar');
	assert.equal(o.aenderung.loeschen_ab, '2027-01-16T10:00:00.000Z');
});

test('Entscheiden: Unzustellbar wird auch vor der Fälligkeit gemeldet', async () => {
	const ndr = h.mailVon('mailer-daemon@example.com', '2026-12-14T09:05:00Z', { subject: 'Mail delivery failed' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([ndr]), { Einstellungen: h.einst('2026-12-15T10:00:00.000Z') }));
	assert.equal(o.weg, 'unzustellbar');
});

test('Entscheiden: echte Antwort geht vor Unzustellbar', async () => {
	const ndr = h.mailVon('postmaster@example.com', '2026-12-14T09:05:00Z', { subject: 'Unzustellbar: Angebot' });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([h.mailVon('einkauf@example.com', '2026-12-15T08:00:00Z')])], entscheidDaten(h.graphAntwort([ndr])));
	assert.equal(o.weg, 'speichern');
	assert.equal(o.kategorie, 'beantwortet');
});

test('Entscheiden: Kollege schreibt intern im Verlauf → keine Antwort, nachfassen', async () => {
	const intern = h.mailVon('kollege@firma.de', '2026-12-15T08:00:00Z', { toRecipients: [r('chef@firma.de')] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([intern])));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: selbst nachgefasst vor 1 Tag → Frist ab dieser Mail, kein Entwurf', async () => {
	const eigen = h.mailVon('angebote@firma.de', '2026-12-16T09:00:00Z', { toRecipients: [r('max@example.com')] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([eigen])));
	assert.equal(o.weg, 'speichern');
	assert.equal(o.kategorie, null);
	assert.deepEqual(o.aenderung, { faellig_am: '2026-12-19T09:00:00.000Z', grund: 'selbst_nachgefasst' });
});

test('Entscheiden: selbst nachgefasst, aber auch danach X Tage keine Antwort → jetzt nachfassen', async () => {
	const eigen = h.mailVon('angebote@firma.de', '2026-12-14T10:00:00Z', { toRecipients: [r('max@example.com')] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([eigen]), { Einstellungen: h.einst('2026-12-17T11:00:00.000Z') }));
	assert.equal(o.weg, 'nachfassen');
});

test('Entscheiden: selbst nachgefasst und Kunde hat geantwortet → beantwortet', async () => {
	const eigen = h.mailVon('angebote@firma.de', '2026-12-16T09:00:00Z', { toRecipients: [r('max@example.com')] });
	const [o] = await h.code(wf, 'Entscheiden', [h.graphAntwort([h.mailVon('max@example.com', '2026-12-16T12:00:00Z')])], entscheidDaten(h.graphAntwort([eigen])));
	assert.equal(o.kategorie, 'beantwortet');
});

test('Entscheiden: Angebot nicht mehr offen → nichts, auch bei Unzustellbar', async () => {
	const ndr = h.mailVon('postmaster@example.com', '2026-12-14T09:05:00Z', { subject: 'Unzustellbar: Angebot' });
	assert.deepEqual(await h.code(wf, 'Entscheiden', [h.graphAntwort([])], entscheidDaten(h.graphAntwort([ndr]), { 'Angebot lesen': h.zeile({ status: 'nachgefasst' }) })), []);
});

test('Unzustellbar-Meldung bauen: rote Teams-Karte an den Kanal aus den Einstellungen', async () => {
	const [o] = await h.code(wf, 'Unzustellbar-Meldung bauen', [{}], { Einstellungen: h.einst(), 'Angebot lesen': h.zeile() });
	assert.equal(o.team_id, h.EINSTELLUNGEN.teams.team_id);
	assert.equal(o.channel_id, h.EINSTELLUNGEN.teams.channel_id);
	assert.equal(o.payload.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
	const k = JSON.parse(o.payload.attachments[0].content);
	assert.equal(k.body[0].text, 'Angebot nicht zugestellt');
	assert.equal(k.body[0].color, 'attention');
});

test('Aufbau: Unzustellbar-Weg endet in derselben Speicherung (Abschluss (Daten) → Angebot abschließen)', () => {
	assert.deepEqual(wf.connections['Unzustellbar-Meldung bauen'].main[0].map((x) => x.node), ['Teams unzustellbar senden']);
	assert.deepEqual(wf.connections['Teams unzustellbar senden'].main[0].map((x) => x.node), ['Abschluss (Daten)']);
});

test('Aufbau: Teams-Fehler beim Unzustellbar-Hinweis hält das Speichern nicht auf', () => {
	assert.equal(h.node(wf, 'Teams unzustellbar senden').onError, 'continueRegularOutput');
});

test('Kategorie: Frist verschoben (selbst nachgefasst) → Kategorie bleibt unverändert', async () => {
	assert.deepEqual(await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot abschließen': {}, 'Angebot lesen': h.zeile(), Entscheiden: { kategorie: null } })), []);
});

test('Kategorie: unzustellbar → Kategorie bleibt unverändert', async () => {
	assert.deepEqual(await h.code(wf, 'Kategorie bestimmen', [{}], katDaten({ 'Angebot abschließen': {}, 'Angebot lesen': h.zeile(), Entscheiden: { weg: 'unzustellbar', kategorie: null } })), []);
});

for (const [name, id] of [['Ergebnis speichern', "={{ $('Angebot für Ergebnis lesen').first().json.id }}"], ['Ergebnis-Links speichern', '={{ $json.id }}']]) {
	test(`Tabelle: "${name}" ändert nur die eine Zeile des eigenen Kunden`, () => {
		const n = h.node(wf, name);
		const c = n.parameters.filters.conditions.map((x) => [x.keyName, x.condition, x.keyValue]);
		assert.deepEqual(c, [['id', 'eq', id], ['kunde_id', 'eq', "={{ $('Einstellungen').first().json.cfg.kunde_id }}"]]);
		assert.equal(n.parameters.matchType, 'allConditions');
	});
}
test('Tabelle: "Ergebnis-Links speichern" schreibt nur die Spalte ergebnis_hashes', () => {
	assert.deepEqual(Object.keys(h.node(wf, 'Ergebnis-Links speichern').parameters.columns.value), ['ergebnis_hashes']);
});
test('Sicherheit: erfolgreiche Ausführungen werden nicht gespeichert (Klartext-Links)', () => {
	assert.equal(wf.settings.saveDataSuccessExecution, 'none');
});
