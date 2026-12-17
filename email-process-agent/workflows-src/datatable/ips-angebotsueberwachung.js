'use strict';
// IPS Angebotsüberwachung: eigenständiger Einzel-Workflow (ohne Sub-Workflows des Agenten), je Kunde eine Kopie.
// Gleiche Logik wie EPA-17/EPA-18/SW Angebot nachfassen (src/angebote.js), dazu Outlook-Kategorie und Teams-Meldung.
const { Workflow, bedingung, bedingungen, uuid } = require('../../tools/lib/n8n');

const GRAPH = 'https://graph.microsoft.com/v1.0';
const S = "$('Einstellungen').first().json.cfg";
const P = `{{ encodeURIComponent(${S}.postfach) }}`;
const TABELLE = 'ips_angebote';
const BUNDESLAENDER = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'];
// Eigene Mail-Eigenschaft für die Nachfass-Entwürfe: nach dem Senden nicht erneut als Angebot zählen.
const PROP_IPS = 'String {00020329-0000-0000-C000-000000000046} Name IPS-Angebot-ID';
const SEITE_HEADER = {
	entries: [
		{ name: 'Content-Type', value: 'text/html; charset=utf-8' },
		{ name: 'Cache-Control', value: 'no-store' },
		{ name: 'Referrer-Policy', value: 'no-referrer' },
		{ name: 'X-Robots-Tag', value: 'noindex' },
		{ name: 'X-Frame-Options', value: 'DENY' },
		{ name: 'X-Content-Type-Options', value: 'nosniff' },
	],
};
// Webhook-Pfad der Ergebnis-Knöpfe: je Kopie ips-ergebnis-<kunde_id> (beim Einrichten im Node "Ergebnis-Link" setzen).
const ERGEBNIS_PFAD_VORLAGE = 'ips-ergebnis-kunde';
const VOLL = { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } };

const EINSTELLUNGEN = `// ===== Kunden-Einstellungen: nur diesen Block je Kunde ändern =====
const EINSTELLUNGEN = {
	kunde_name: '<Kundenname>',               // steht ganz oben in jeder Telegram-Meldung, z. B. 'Müller Logistik GmbH'
	kunde_id: '<kunde>',                      // Kürzel, z. B. 'mueller-logistik'
	postfach: '<postfach@ihre-domain.de>',    // überwachtes Postfach
	tage: 3,                                  // spätestens nach X Tagen ohne Antwort nachfassen (1–30), s. frist_art
	anzahl: 1,                                // Nachfass-Entwürfe je Angebot (1–3)
	zeitzone: 'Europe/Berlin',
	geschaeftszeiten: { tage: [1, 2, 3, 4, 5], von: '08:00', bis: '17:00' }, // Arbeitstage (1 = Mo … 7 = So); Nachfass-Termin nie außerhalb von/bis
	sprache: 'de',                            // 'de' oder 'en'
	anrede_stil: 'Sie',                       // 'Sie' oder 'Du'
	signatur: 'Mit freundlichen Grüßen\\nIhr Team',
	aufbewahrung_tage: 30,                    // Einträge nach Abschluss so lange behalten
	teams: { team_id: '<team-id>', channel_id: '<kanal-id>' },
	telegram_chat_id: '<chat-id>',            // Telegram-Chat für Meldungen, wenn der Workflow hängt
	wochenbericht: true,                      // jeden Montag 8 Uhr Wochenbericht in Teams (false = aus)
	vor_ablauf_tage: 2,                       // steht "gültig bis" im Angebot: so viele Tage vor Ablauf nachfassen (0–14)
	grosse_angebote: { ab_betrag: 0, tage: 2 }, // ab diesem Betrag in € schon nach "tage" Tagen nachfassen (0 = aus)
	frist_art: 'werktage',                    // 'werktage' (ohne Wochenende, Feiertage, freie Tage) oder 'kalendertage'
	bundesland: '',                           // für regionale Feiertage, z. B. 'BY', 'NW' ('' = nur bundesweite)
	freie_tage: [],                           // zusätzlich frei, z. B. ['12-24', '12-31'] (jedes Jahr) oder ['2027-05-07']
	kategorien: {
		offen: { name: 'Angebot offen', farbe: 'preset3' },             // gelb
		nachgefasst: { name: 'Angebot nachgefasst', farbe: 'preset1' }, // orange
		beantwortet: { name: 'Angebot beantwortet', farbe: 'preset4' }, // grün
	},
};
// ===== Ende Kunden-Einstellungen =====`;

function graph(wf, name, pos, methode, url, extra = {}, optionen = {}) {
	const p = { method: methode, url, authentication: 'predefinedCredentialType', nodeCredentialType: 'microsoftOutlookOAuth2Api', options: optionen };
	if (extra.query) {
		p.sendQuery = true;
		p.specifyQuery = 'keypair';
		p.queryParameters = { parameters: Object.entries(extra.query).map(([name, value]) => ({ name, value })) };
	}
	if (extra.body) {
		p.sendBody = true;
		p.specifyBody = 'json';
		p.jsonBody = extra.body;
	}
	return wf.node(name, 'n8n-nodes-base.httpRequest', pos, p, { ...Workflow.retry(), ...(extra.node || {}) });
}

module.exports = function () {
	const wf = new Workflow('IPS Angebotsüberwachung');
	wf.settings.timezone = 'Europe/Berlin';
	// Erfolgreiche Ausführungen enthalten Klartext-Links der Gewonnen/Verloren-Knöpfe und werden nicht gespeichert (wie EPA-07).
	wf.settings.saveDataSuccessExecution = 'none';

	wf.notiz('Notiz Zweck', [-140, -760], [
		'## IPS Angebotsüberwachung (je Kunde eine Kopie)',
		'**Zweck:** Merkt sich jedes Angebot, das aus dem Postfach an jemanden außerhalb der Firma geht (nur das erste je Mailverlauf), markiert es in Outlook mit „Angebot offen“ und legt spätestens nach X Tagen ohne Antwort einen Nachfass-Entwurf als Antwort an die Empfänger an. Dazu eine Teams-Meldung mit Link zum Entwurf. Es wird nie automatisch gesendet.',
		'**Einrichten:** 1) Workflow duplizieren und umbenennen (z. B. „IPS Angebotsüberwachung mueller-logistik“). 2) Im Node „Einstellungen“ nur den markierten Block ausfüllen (kunde_name steht ganz oben in jeder Telegram-Meldung). 3) Outlook-Credential im Trigger und in allen Graph-Nodes, Teams-Credential in den Teams-Nodes, Telegram-Credential in „Telegram senden“ wählen. 4) Im Node „Ergebnis-Link“ den Pfad auf ips-ergebnis-<kunde_id> setzen (z. B. ips-ergebnis-mueller-logistik). 5) Veröffentlichen. Die Tabelle ips_angebote teilen sich alle Kunden (Spalte kunde_id).',
		'**Ablauf:** Neue Mail in „Gesendete Elemente“ → je Mail ein Einzelaufruf (erfassen): Angebot? → merken + Kategorie „Angebot offen“. Stündlich → fällige Angebote → je Angebot ein Einzelaufruf (nachfassen): Antwort von außerhalb der Firma seit dem Angebot (keine Abwesenheitsnotiz)? → „Angebot beantwortet“; Unzustellbar-Meldung → Teams-Hinweis, kein Nachfassen; schon selbst nachgefasst → Frist ab dieser Mail; sonst Entwurf + Teams + „Angebot nachgefasst“.',
		'**Meldung an den Betreiber (Telegram):** Fehler im Ablauf (Error Trigger „Bei Fehler“ im selben Workflow), jede Stunde Prüfung, ob Postfach und Teams-Kanal erreichbar sind (Zugang abgelaufen?). Nur technische Fehler, keine Meldungen zu Angeboten. Gleiche Meldungen werden entprellt.',
		'**Angebot verstehen:** Betrag und „gültig bis“ werden aus dem Angebot gelesen (feste Regeln). Läuft die Gültigkeit vor der normalen Frist ab, wird vor_ablauf_tage Tage vorher nachgefasst; der Entwurf nennt die Gültigkeit, die Teams-Karte Wert und Gültigkeit. Große Angebote (grosse_angebote) früher nachfassen. **Wochenbericht:** jeden Montag 8 Uhr in Teams (Vorwoche: verschickt, beantwortet, davon nach dem Nachfassen, offen, Angebotswerte).',
		'**Antwort erkennen:** Mailverlauf, Mails der Empfänger, Antworten per In-Reply-To-Kopfzeile (auch bei geändertem Betreff oder neuem Verlauf) und Betreff-Suche (Angebotsnummer bzw. Kern-Betreff ohne AW/RE/WG; nur von Empfängern oder aus deren Firmen-Domain). **Fristen:** frist_art „werktage“ zählt ohne Wochenende, gesetzliche Feiertage (bundesweit, mit bundesland regional) und freie_tage.',
		'**Gewonnen/Verloren:** Knöpfe in der Nachfass-Karte und im Wochenbericht (Liste „Ergebnis noch offen“). Der Link öffnet eine Bestätigungsseite (Webhook ips-ergebnis-<kunde_id>), erst der Klick dort speichert. Gespeichert wird nur der Hash des Links. Offene Angebote werden danach nicht mehr nachgefasst. Der Wochenbericht zeigt Gewonnen, Verloren und die Abschlussquote.',
		'**Logik:** src/angebote.js (Erkennung, Nachfass-Text, Teams-Text), src/ipsAngebot.js (Betrag, Gültigkeit, Werktage), src/ipsVerlauf.js (Thread/Betreff), src/fristen.js (Feiertage), src/ipsErgebnis.js (Gewonnen/Verloren). Mails aus der eigenen Firma, Abwesenheitsnotizen und Unzustellbar-Meldungen zählen nie als Antwort.',
	].join('\n'), { breite: 980, hoehe: 600 });

	// ---------------------------------------------------------------- Auslöser und Einstellungen
	const gesendet = wf.node('Neue Mail in Gesendete Elemente', 'n8n-nodes-base.microsoftOutlookTrigger', [0, -300], {
		pollTimes: { item: [{ mode: 'everyMinute' }] },
		authentication: 'microsoftOutlookOAuth2Api',
		event: 'messageReceived',
		output: 'fields',
		fields: ['receivedDateTime'],
		filters: { foldersToInclude: ['sentitems'], readStatus: 'both' },
		options: {},
	});
	const stuendlich = wf.node('Stündlich', 'n8n-nodes-base.scheduleTrigger', [0, -100], {
		rule: { interval: [{ field: 'cronExpression', expression: '20 6-19 * * *' }] },
	});
	const einzel = wf.trigger('Bei Einzelaufruf', [0, 100], [
		['aktion', 'string'],
		['graph_id', 'string'],
		['angebot_id', 'string'],
		['jetzt', 'string'],
	]);
	const beiFehler = wf.node('Bei Fehler', 'n8n-nodes-base.errorTrigger', [0, 300], {});
	const wochen = wf.node('Wochenbericht', 'n8n-nodes-base.scheduleTrigger', [0, 500], {
		rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1' }] },
	});
	const ergebnisLink = wf.node('Ergebnis-Link', 'n8n-nodes-base.webhook', [0, 700], {
		multipleMethods: true,
		httpMethod: ['GET', 'POST'],
		path: ERGEBNIS_PFAD_VORLAGE,
		responseMode: 'responseNode',
		options: {},
	}, { webhookId: uuid('IPS', 'ips-ergebnis') });
	const einstellungen = wf.code('Einstellungen', [240, -100], ['ipsAlarm', 'ipsErgebnis'], `
${EINSTELLUNGEN}

const E = EINSTELLUNGEN;
const fehler = [];
if (!String(E.kunde_name || '').trim() || /[<>]/.test(String(E.kunde_name)) || String(E.kunde_name).length > 80) fehler.push('kunde_name');
if (!/^[a-z0-9][a-z0-9_-]{1,40}$/i.test(String(E.kunde_id))) fehler.push('kunde_id');
if (!/^[^@<>\\s]+@[^@<>\\s]+\\.[A-Za-z]{2,}$/.test(String(E.postfach))) fehler.push('postfach');
if (!Number.isInteger(E.tage) || E.tage < 1 || E.tage > 30) fehler.push('tage (1–30)');
if (!Number.isInteger(E.anzahl) || E.anzahl < 1 || E.anzahl > 3) fehler.push('anzahl (1–3)');
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(E.teams && E.teams.team_id))) fehler.push('teams.team_id');
if (!/^19:.+@thread\\./.test(String(E.teams && E.teams.channel_id))) fehler.push('teams.channel_id');
if (!/^-?\\d{5,20}$/.test(String(E.telegram_chat_id))) fehler.push('telegram_chat_id');
if (E.wochenbericht !== undefined && typeof E.wochenbericht !== 'boolean') fehler.push('wochenbericht (true/false)');
if (E.vor_ablauf_tage !== undefined && (!Number.isInteger(E.vor_ablauf_tage) || E.vor_ablauf_tage < 0 || E.vor_ablauf_tage > 14)) fehler.push('vor_ablauf_tage (0–14)');
const g = E.grosse_angebote;
if (g !== undefined && (!g || typeof g !== 'object' || typeof g.ab_betrag !== 'number' || !(g.ab_betrag >= 0) || (g.ab_betrag > 0 && (!Number.isInteger(g.tage) || g.tage < 1 || g.tage > 30)))) fehler.push('grosse_angebote');
if (E.frist_art !== undefined && !['werktage', 'kalendertage'].includes(E.frist_art)) fehler.push("frist_art ('werktage'/'kalendertage')");
if (E.bundesland !== undefined && E.bundesland !== '' && !${JSON.stringify(BUNDESLAENDER)}.includes(String(E.bundesland).toUpperCase())) fehler.push('bundesland (z. B. BY, NW)');
if (E.freie_tage !== undefined && (!Array.isArray(E.freie_tage) || E.freie_tage.some((x) => !/^(\\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$/.test(String(x))))) fehler.push("freie_tage (['MM-TT'] oder ['JJJJ-MM-TT'])");
const gt = E.geschaeftszeiten && E.geschaeftszeiten.tage;
if (gt !== undefined && (!Array.isArray(gt) || !gt.length || gt.some((x) => !Number.isInteger(x) || x < 1 || x > 7))) fehler.push('geschaeftszeiten.tage (1–7)');
for (const k of ['offen', 'nachgefasst', 'beantwortet']) if (!E.kategorien || !E.kategorien[k] || !String(E.kategorien[k].name || '').trim()) fehler.push('kategorien.' + k);
if (fehler.length) throw new Error('Einstellungen unvollständig: ' + fehler.join(', '));
const cfg = { ...E, postfach: E.postfach.toLowerCase(), ki_hinweistext: '', angebote: { aktiv: true, tage: E.tage, anzahl: E.anzahl } };
const jetzt = new Date().toISOString();
const lief = (n) => { try { return $(n).isExecuted; } catch (x) { return false; } };
if (lief('Bei Fehler')) {
	return [{ json: { weg: 'fehler', cfg, jetzt, fehler: ipsAlarm.fehlerLesen($('Bei Fehler').first().json) } }];
}
if (lief('Ergebnis-Link')) {
	return [{ json: { weg: 'ergebnis', cfg, jetzt, anfrage: ipsErgebnis.anfrageLesen(require('crypto'), $('Ergebnis-Link').first().json) } }];
}
if (lief('Wochenbericht')) {
	return E.wochenbericht === false ? [] : [{ json: { weg: 'bericht', cfg, jetzt } }];
}
if (lief('Bei Einzelaufruf')) {
	const e = $('Bei Einzelaufruf').first().json;
	const j = e.jetzt && Number.isFinite(new Date(e.jetzt).getTime()) ? new Date(e.jetzt).toISOString() : jetzt;
	return [{ json: { weg: e.aktion === 'nachfassen' ? 'nachfassen' : 'erfassen', cfg, graph_id: String(e.graph_id || ''), angebot_id: String(e.angebot_id || ''), jetzt: j } }];
}
if (lief('Neue Mail in Gesendete Elemente')) {
	return $input.all().filter((i) => i.json && i.json.id).map((i) => ({ json: { weg: 'einzeln', cfg, aktion: 'erfassen', graph_id: i.json.id, angebot_id: '', jetzt } }));
}
return [{ json: { weg: 'zeitplan', cfg, jetzt } }];
`);
	const weiche = wf.node('Was ist zu tun?', 'n8n-nodes-base.switch', [460, -100], {
		mode: 'rules',
		rules: {
			values: ['einzeln', 'zeitplan', 'erfassen', 'nachfassen', 'fehler', 'bericht', 'ergebnis'].map((w) => ({
				conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: {},
	});
	const einzeln = wf.node('Einzeln bearbeiten', 'n8n-nodes-base.executeWorkflow', [1120, -400], {
		workflowId: { __rl: true, mode: 'id', value: '={{ $workflow.id }}' },
		workflowInputs: {
			mappingMode: 'defineBelow',
			value: { aktion: '={{ $json.aktion }}', graph_id: '={{ $json.graph_id }}', angebot_id: '={{ $json.angebot_id }}', jetzt: '={{ $json.jetzt }}' },
			matchingColumns: [],
			schema: ['aktion', 'graph_id', 'angebot_id', 'jetzt'].map((n) => ({ id: n, displayName: n, required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false })),
			attemptToConvertTypes: false,
			convertFieldsToString: false,
		},
		mode: 'each',
		options: { waitForSubWorkflow: true },
	}, { onError: 'continueRegularOutput' });

	// ---------------------------------------------------------------- Zeitplan: fällige Angebote, Aufräumen
	const faellig = wf.tabelle('Fällige Angebote lesen', [680, -260], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['status', 'eq', 'offen'], ['faellig_am', 'lte', "={{ $('Einstellungen').first().json.jetzt }}"]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const aufteilen = wf.code('Fällige aufteilen', [900, -260], [], `
const jetzt = $('Einstellungen').first().json.jetzt;
// Höchstens 50 je Lauf, der Rest kommt im nächsten Lauf.
return $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined && z.angebot_id)
	.sort((a, b) => String(a.faellig_am).localeCompare(String(b.faellig_am))).slice(0, 50)
	.map((z) => ({ json: { aktion: 'nachfassen', graph_id: '', angebot_id: z.angebot_id, jetzt } }));
`);
	const loeschen = wf.tabelle('Alte Einträge löschen', [680, -120], 'deleteRows', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['loeschen_ab', 'lt', "={{ $('Einstellungen').first().json.jetzt }}"]],
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });

	// ---------------------------------------------------------------- Zeitplan: hängt etwas? (Telegram an den Betreiber)
	// Unter den anderen Zeitplan-Zweigen platziert: n8n (Ausführungsreihenfolge v1) arbeitet Zweige von oben nach unten ab,
	// so sind die fälligen Angebote schon gelesen, wenn der Zustand geprüft wird.
	const postfachPruefen = graph(wf, 'Postfach prüfen', [680, -10], 'GET', `=${GRAPH}/users/${P}/mailFolders/sentitems`,
		{ query: { $select: 'id' }, node: { retryOnFail: false, executeOnce: true, alwaysOutputData: true } }, VOLL);
	const teamsPruefen = wf.node('Teams prüfen', 'n8n-nodes-base.httpRequest', [900, -10], {
		method: 'GET',
		url: `=${GRAPH}/teams/{{ encodeURIComponent(${S}.teams.team_id) }}/channels/{{ encodeURIComponent(${S}.teams.channel_id) }}`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendQuery: true,
		specifyQuery: 'keypair',
		queryParameters: { parameters: [{ name: '$select', value: 'id' }] },
		options: { ...VOLL, timeout: 20000 },
	}, { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' });
	const zustand = wf.code('Zustand prüfen', [1120, -10], ['ipsAlarm'], `
const c = ${S};
const lief = (n) => { try { return $(n).isExecuted; } catch (x) { return false; } };
const r = ipsAlarm.zustandPruefen({
	kunde_name: c.kunde_name,
	kunde_id: c.kunde_id,
	postfach_status: ($('Postfach prüfen').first().json || {}).statusCode,
	teams_status: ($input.first().json || {}).statusCode,
	jetzt: $('Einstellungen').first().json.jetzt,
	zone: c.zeitzone,
	speicher: $getWorkflowStaticData('global'),
});
if (!r.text) return [];
return [{ json: { chat_id: String(c.telegram_chat_id), text: r.text } }];
`);
	const fehlerMeldung = wf.code('Fehlermeldung bauen', [680, 760], ['ipsAlarm'], `
const e = $('Einstellungen').first().json;
const t = ipsAlarm.fehlerMeldung({ kunde_name: e.cfg.kunde_name, kunde_id: e.cfg.kunde_id, fehler: e.fehler, jetzt: e.jetzt, zone: e.cfg.zeitzone, speicher: $getWorkflowStaticData('global') });
if (!t) return [];
return [{ json: { chat_id: String(e.cfg.telegram_chat_id), text: t } }];
`);
	const telegram = wf.node('Telegram senden', 'n8n-nodes-base.telegram', [1340, -10], {
		resource: 'message',
		operation: 'sendMessage',
		chatId: '={{ $json.chat_id }}',
		text: '={{ $json.text }}',
		additionalFields: { appendAttribution: false, disable_web_page_preview: true },
	}, { onError: 'continueRegularOutput' });

	// ---------------------------------------------------------------- erfassen: ist die gesendete Mail ein Angebot?
	const mailLaden = graph(wf, 'Gesendete Mail laden', [680, 100], 'GET', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.graph_id) }}`, {
		query: { $select: 'id,internetMessageId,conversationId,subject,uniqueBody,toRecipients,ccRecipients,sentDateTime,isDraft,hasAttachments', $expand: `singleValueExtendedProperties($filter=id eq '${PROP_IPS}')` },
	});
	const anhaenge = graph(wf, 'Anhänge auflisten', [900, 100], 'GET', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}/attachments`,
		{ query: { $select: 'name', $top: '50' }, node: { onError: 'continueRegularOutput', alwaysOutputData: true } });
	const gemerkte = wf.tabelle('Gemerkte Angebote lesen', [1120, 100], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['conversation_id', 'eq', "={{ $('Gesendete Mail laden').first().json.conversationId || '__kein_verlauf__' }}"]],
	}, { alwaysOutputData: true, executeOnce: true });
	const pruefen = wf.code('Angebot prüfen', [1340, 100], ['angebote', 'fristen', 'ipsAngebot'], `
const c = ${S};
const mail = $('Gesendete Mail laden').first().json;
const a = $('Anhänge auflisten').first().json || {};
const anhaenge = (a.value || []).map((x) => ({ name: String(x.name || '') }));
const vorhandene = $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const p = angebote.erfassungPruefen({ angebote: c.angebote, postfach: c.postfach, mail, anhaenge, vorhandene, propId: ${JSON.stringify(PROP_IPS)}, erweitert: true });
// Kein Angebot (oder schon gemerkt, vom Workflow selbst, nur intern): hier endet der Lauf.
if (!p.erfassen) return [];
const z = angebote.neueZeile({ kunde_id: c.kunde_id, mail, empfaenger: p.empfaenger, angebote: c.angebote, cfg: c, angebot_id: 'A-' + require('crypto').randomUUID() });
// Angebot verstehen: Betrag und "gültig bis" (nur aus dem neuen Teil der Mail), Frist vor Ablauf bzw. früher bei großen Angeboten.
const d = ipsAngebot.details({ betreff: mail.subject, inhalt: (mail.uniqueBody && mail.uniqueBody.content) || '', gesendet_am: z.gesendet_am, zone: c.zeitzone });
const f = ipsAngebot.frist({ start: z.gesendet_am, tage: c.angebote.tage, cfg: c, gueltig_bis: d.gueltig_bis, betrag: d.betrag, faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
return [{ json: { ...z, betrag: d.betrag, gueltig_bis: d.gueltig_bis || '', faellig_am: f.faellig_am } }];
`);
	const merken = wf.tabelle('Angebot merken', [1560, 100], 'insert', TABELLE);

	// ---------------------------------------------------------------- nachfassen: kam eine Antwort?
	const lesen = wf.tabelle('Angebot lesen', [680, 400], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['angebot_id', 'eq', "={{ $json.angebot_id || '__kein_angebot__' }}"]],
	}, { alwaysOutputData: true });
	const vorbereiten = wf.code('Antwortsuche vorbereiten', [900, 400], ['angebote', 'ipsVerlauf'], `
const z = $input.first().json || {};
if (z.id === undefined || z.status !== 'offen') return [];
const e = angebote.empfaengerLesen(z);
const q = (s) => String(s || '').replace(/'/g, "''");
const seit = new Date(z.gesendet_am).toISOString();
const absender = [...e.an, ...e.cc].map((r) => String(r.adresse || '').toLowerCase()).filter((x) => /^[^@\\s']+@[^@\\s']+$/.test(x)).slice(0, 10);
const von = absender.length ? absender.map((x) => "from/emailAddress/address eq '" + q(x) + "'").join(' or ') : "from/emailAddress/address eq 'niemand@example.invalid'";
// Antworten außerhalb des Verlaufs: per In-Reply-To-Kopfzeile und per Betreff (Angebotsnummer bzw. Kern-Betreff).
const kopf = ipsVerlauf.kopfzeilenFilter(z.angebot_message_id) || "singleValueExtendedProperties/any(ep: ep/id eq 'String 0x1042' and ep/value eq 'keine-id@example.invalid')";
const wort = ipsVerlauf.suchbegriff(z.betreff);
return [{ json: { filter_verlauf: "conversationId eq '" + q(z.conversation_id) + "'", filter_absender: 'receivedDateTime ge ' + seit + ' and (' + von + ')', filter_kopfzeile: kopf, suche_betreff: wort ? '"subject:' + wort + '"' : '', empfaenger: absender } }];
`);
	const verlauf = graph(wf, 'Verlauf lesen', [1120, 400], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter_verlauf }}', $select: 'from,receivedDateTime,sentDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '100' },
		node: { retryOnFail: false },
	}, VOLL);
	const antworten = graph(wf, 'Empfänger-Antworten lesen', [1340, 400], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_absender }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview', $top: '50' },
		node: { retryOnFail: false, executeOnce: true },
	}, VOLL);
	const kopfzeile = graph(wf, 'Antworten per Kopfzeile lesen', [1120, 600], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_kopfzeile }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '50' },
		node: { retryOnFail: false, executeOnce: true },
	}, VOLL);
	const betreffSuche = graph(wf, 'Betreff-Suche lesen', [1340, 600], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $search: "={{ $('Antwortsuche vorbereiten').first().json.suche_betreff || '\"subject:keinsuchbegriffvorhanden\"' }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '50' },
		node: { retryOnFail: false, executeOnce: true },
	}, VOLL);
	const entscheiden = wf.code('Entscheiden', [1560, 400], ['angebote', 'fristen', 'ipsAngebot', 'ipsVerlauf'], `
const c = ${S};
const z = $('Angebot lesen').first().json;
const jetzt = $('Einstellungen').first().json.jetzt;
const lesen = (r) => (Number(r && r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value : null);
const v = lesen($('Verlauf lesen').first().json);
// Verlauf nicht lesbar: lieber nichts tun als ungeprüft nachfassen; der nächste Lauf versucht es erneut.
if (!v) return [];
const a = lesen($input.first().json) || [];
const optional = (n) => { try { return lesen($(n).first().json) || []; } catch (x) { return []; } };
const vorb = (() => { try { return $('Antwortsuche vorbereiten').first().json || {}; } catch (x) { return {}; } })();
// Zusätzlich: Antworten per In-Reply-To-Kopfzeile und per Betreff (auch bei geändertem Betreff / neuem Verlauf).
// Nicht lesbar (z. B. Suche nicht verfügbar): dann zählen nur Verlauf und Empfänger wie bisher.
const t = ipsVerlauf.treffer({ betreff: z.betreff, empfaenger: vorb.empfaenger || [], postfach: c.postfach, kopfzeile: optional('Antworten per Kopfzeile lesen'), betreffSuche: optional('Betreff-Suche lesen') });
const auswerten = (messages) => angebote.verlaufAuswerten({ messages, postfach: c.postfach, seit: z.gesendet_am });
const m = ipsVerlauf.zusammenfuehren({ quellen: { verlauf: v, kopfzeile: t.kopfzeile, empfaenger: a, betreff: t.betreff }, auswerten });
// Echte Antwort = Mail von außerhalb der Firma (keine Abwesenheitsnotiz, keine Unzustellbar-Meldung, kein Kollege).
const r = auswerten(m.messages);
const d = angebote.entscheiden({ zeile: z, angebote: c.angebote, jetzt, beantwortet: r.antwort });
if (d.weg === 'beantwortet') return [{ json: { weg: 'speichern', grund: d.grund, antwort_ueber: m.antwort_ueber, kategorie: 'beantwortet', aenderung: { status: angebote.STATUS.BEANTWORTET, grund: d.grund, ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
if (d.weg === 'beenden') return [];
// Angebot kam zurück (Unzustellbar-Meldung): melden, nicht nachfassen.
if (r.unzustellbar) return [{ json: { weg: 'unzustellbar', grund: 'unzustellbar', kategorie: null, aenderung: { status: angebote.STATUS.BEENDET, grund: 'unzustellbar', ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
if (d.weg !== 'nachfassen') return [];
// Ein Mitarbeiter hat schon selbst nachgefasst: Frist ab dieser Mail neu rechnen.
if (r.letzteEigene) {
	const neu = ipsAngebot.faellig(r.letzteEigene, ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage), c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	if (new Date(neu).getTime() > new Date(jetzt).getTime()) return [{ json: { weg: 'speichern', grund: 'selbst_nachgefasst', kategorie: null, aenderung: { faellig_am: neu, grund: 'selbst_nachgefasst' } } }];
}
return [{ json: { weg: 'nachfassen', grund: d.grund, nr: Number(z.nachfass_nr || 0) + 1 } }];
`);
	const antwortWeiche = wf.node('Antwort gekommen?', 'n8n-nodes-base.switch', [1780, 400], {
		mode: 'rules',
		rules: {
			values: ['speichern', 'nachfassen', 'unzustellbar'].map((w) => ({
				conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: {},
	});

	// ---------------------------------------------------------------- beantwortet
	const abschlussDaten = wf.code('Abschluss (Daten)', [2000, 300], [], `
return [{ json: $('Entscheiden').first().json.aenderung }];
`);
	const abschluss = wf.tabelle('Angebot abschließen', [2220, 300], 'update', TABELLE, {
		bedingungen: [['id', 'eq', "={{ $('Angebot lesen').first().json.id }}"], ['status', 'eq', 'offen']],
	});

	// ---------------------------------------------------------------- nachfassen: Entwurf, Teams, fortschreiben
	const textBauen = wf.code('Nachfass-Text bauen', [2000, 520], ['angebote', 'entwurf', 'ipsAngebot'], `
const c = ${S};
const z = $('Angebot lesen').first().json;
const e = angebote.empfaengerLesen(z);
const erster = e.an[0] || e.cc[0] || {};
const zusatz = ipsAngebot.gueltigSatz({ gueltig_bis: z.gueltig_bis, jetzt: $('Einstellungen').first().json.jetzt, sprache: c.sprache, anrede_stil: c.anrede_stil, zone: c.zeitzone });
const t = angebote.nachfassText({ config: c, name: erster.name || '', gesendet_am: z.gesendet_am, zone: c.zeitzone, referenz: '', nr: $('Entscheiden').first().json.nr, entwurf, zusatz });
const liste = (x) => x.map((r) => String(r.adresse || '').trim().toLowerCase()).filter((a) => /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$/i.test(a)).slice(0, 20).map((a) => ({ emailAddress: { address: a } }));
const an = liste(e.an);
const cc = liste(e.cc);
if (!an.length && !cc.length) throw new Error('Keine Empfänger für den Nachfass-Entwurf (Angebot ' + z.angebot_id + ')');
return [{ json: { html: t.html, an: an.length ? an : cc, cc: an.length ? cc : [] } }];
`);
	const mailSuchen = graph(wf, 'Angebot-Mail suchen', [2220, 520], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "=internetMessageId eq '{{ String($('Angebot lesen').first().json.angebot_message_id).replace(/'/g, \"''\") }}'", $select: 'id,subject', $top: '2' },
	});
	const antwortAnlegen = graph(wf, 'Nachfass-Antwort anlegen', [2440, 520], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.value && $json.value[0] && $json.value[0].id) || 'angebot-nicht-gefunden') }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } });
	const befuellen = graph(wf, 'Nachfass-Entwurf befüllen', [2660, 520], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}`, {
		body: `={{ JSON.stringify({ toRecipients: $('Nachfass-Text bauen').first().json.an, ccRecipients: $('Nachfass-Text bauen').first().json.cc, body: { contentType: 'HTML', content: $('Nachfass-Text bauen').first().json.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_IPS)}, value: $('Angebot lesen').first().json.angebot_id }], ...(String(($('Angebot-Mail suchen').first().json.value || [{}])[0].subject || '').trim() ? {} : { subject: 'RE: Unser Angebot' }) }) }}`,
	});
	const meldung = wf.code('Meldung bauen', [2880, 520], ['angebote', 'ipsAngebot', 'ipsErgebnis'], `
const c = ${S};
const z = $('Angebot lesen').first().json;
const d = $input.first().json || {};
const k = angebote.followUpKarte({ zeile: z, zone: c.zeitzone, jetzt: $('Einstellungen').first().json.jetzt, entwurf_id: d.id });
// Angebotswert und Gültigkeit unter die Empfänger-Zeile.
const extra = ipsAngebot.kartenZeilen({ betrag: z.betrag, gueltig_bis: z.gueltig_bis, jetzt: $('Einstellungen').first().json.jetzt, zone: c.zeitzone });
k.karte.body.splice(3, 0, ...extra.map((t) => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Small' })));
// Knöpfe Gewonnen/Verloren (Link mit neuem Token; gespeichert wird nur der Hash, s. Fortschreiben).
const l = ipsErgebnis.links({ c: require('crypto'), basis: ipsErgebnis.basisUrl($execution.resumeUrl), kunde_id: c.kunde_id, angebot_id: z.angebot_id });
k.karte.body.push(...ipsErgebnis.kartenKnoepfe(l));
const payload = { body: { contentType: 'html', content: '<attachment id="karte1"></attachment>' }, attachments: [{ id: 'karte1', contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: JSON.stringify(k.karte) }] };
return [{ json: { team_id: c.teams.team_id, channel_id: c.teams.channel_id, payload, entwurf_id: d.id || '', ergebnis_hash: l.hash } }];
`);
	const teams = wf.node('Teams-Meldung senden', 'n8n-nodes-base.httpRequest', [3100, 520], {
		method: 'POST',
		url: `=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.payload) }}',
		options: { ...VOLL, timeout: 20000 },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });
	// ---------------------------------------------------------------- unzustellbar: melden, nicht nachfassen
	const unzMeldung = wf.code('Unzustellbar-Meldung bauen', [2000, 760], ['angebote'], `
const c = ${S};
const z = $('Angebot lesen').first().json;
const k = angebote.unzustellbarKarte({ zeile: z, zone: c.zeitzone });
const payload = { body: { contentType: 'html', content: '<attachment id="karte1"></attachment>' }, attachments: [{ id: 'karte1', contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: JSON.stringify(k) }] };
return [{ json: { team_id: c.teams.team_id, channel_id: c.teams.channel_id, payload } }];
`);
	const unzTeams = wf.node('Teams unzustellbar senden', 'n8n-nodes-base.httpRequest', [2220, 760], {
		method: 'POST',
		url: `=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.payload) }}',
		options: { ...VOLL, timeout: 20000 },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });

	const fortDaten = wf.code('Fortschreiben (Daten)', [3320, 520], ['angebote', 'fristen', 'ipsAngebot', 'ipsErgebnis'], `
const c = ${S};
const z = $('Angebot lesen').first().json;
const t = $input.first().json || {};
const teamsOk = Number(t.statusCode) === 201;
// Der Entwurf liegt im Postfach; die Runde zählt auch, wenn Teams nicht erreichbar war (kein stündlicher Neuversuch).
const jetzt = $('Einstellungen').first().json.jetzt;
const tage = ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage);
const n = angebote.nachNachfassen({ zeile: z, angebote: { ...c.angebote, tage }, cfg: c, jetzt, entwurf_id: $('Meldung bauen').first().json.entwurf_id, aufbewahrung_tage: c.aufbewahrung_tage });
// Nächste Runde in Werktagen (frist_art), sonst wie bisher.
if (n.faellig_am) n.faellig_am = ipsAngebot.faellig(jetzt, tage, c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
const h = $('Meldung bauen').first().json.ergebnis_hash;
return [{ json: { ...n, grund: teamsOk ? '' : 'teams_fehlgeschlagen', ...(teamsOk && h ? { ergebnis_hashes: ipsErgebnis.hashHinzu(z.ergebnis_hashes, h) } : {}) } }];
`);
	const fort = wf.tabelle('Angebot fortschreiben', [3540, 520], 'update', TABELLE, {
		bedingungen: [['id', 'eq', "={{ $('Angebot lesen').first().json.id }}"], ['status', 'eq', 'offen']],
	});

	// ---------------------------------------------------------------- Outlook-Kategorie am Angebot (Komfort, stört nie)
	const katBestimmen = wf.code('Kategorie bestimmen', [3760, 100], [], `
const c = ${S};
const lief = (n) => { try { return $(n).isExecuted; } catch (x) { return false; } };
let art = null;
let mid = '';
if (lief('Angebot merken')) { art = 'offen'; mid = $('Angebot prüfen').first().json.angebot_message_id; }
else if (lief('Angebot fortschreiben')) { art = 'nachgefasst'; mid = $('Angebot lesen').first().json.angebot_message_id; }
else if (lief('Angebot abschließen')) { art = $('Entscheiden').first().json.kategorie || null; mid = $('Angebot lesen').first().json.angebot_message_id; }
if (!art || !mid) return [];
const k = c.kategorien;
return [{ json: { name: k[art].name, farbe: k[art].farbe || 'preset7', alle: ['offen', 'nachgefasst', 'beantwortet'].map((x) => k[x].name), internet_message_id: mid } }];
`);
	// Legt die Kategorie in der Kategorienliste des Postfachs an; gibt es sie schon, antwortet Microsoft mit einem Fehler, der ignoriert wird.
	const katAnlegen = graph(wf, 'Kategorie anlegen', [3980, 100], 'POST', `=${GRAPH}/users/${P}/outlook/masterCategories`,
		{ body: "={{ JSON.stringify({ displayName: $json.name, color: $json.farbe }) }}", node: { retryOnFail: false } }, VOLL);
	const katSuchen = graph(wf, 'Angebot-Mail für Kategorie suchen', [4200, 100], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "=internetMessageId eq '{{ String($('Kategorie bestimmen').first().json.internet_message_id).replace(/'/g, \"''\") }}'", $select: 'id,categories', $top: '2' },
		node: { retryOnFail: false },
	}, VOLL);
	const katBerechnen = wf.code('Kategorien berechnen', [4420, 100], [], `
const k = $('Kategorie bestimmen').first().json;
const r = $input.first().json || {};
const mails = Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value : [];
// Eigene Angebots-Kategorien ersetzen, andere Kategorien des Mitarbeiters bleiben.
return mails.map((m) => ({ json: { graph_id: m.id, categories: [...(m.categories || []).filter((x) => !k.alle.includes(x)), k.name] } }));
`);
	const katSetzen = graph(wf, 'Kategorie setzen', [4640, 100], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.graph_id) }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: { retryOnFail: false } }, VOLL);

	// ---------------------------------------------------------------- Wochenbericht (Montag 8 Uhr, Teams)
	const alleLesen = wf.tabelle('Alle Angebote lesen', [680, 1000], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const berichtBauen = wf.code('Wochenbericht bauen', [900, 1000], ['ipsAngebot', 'ipsErgebnis'], `
const c = ${S};
const zeilen = $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const jetzt = $('Einstellungen').first().json.jetzt;
const w = ipsAngebot.wochenbericht({ zeilen, jetzt, zone: c.zeitzone, kunde_name: c.kunde_name });
// Gewonnen/Verloren ergänzen und Angebote ohne Ergebnis mit Knöpfen auflisten (neue Links, gespeichert wird nur der Hash).
const crypto = require('crypto');
const basis = ipsErgebnis.basisUrl($execution.resumeUrl);
const b = ipsErgebnis.berichtErgaenzen({ bericht: w, zeilen, jetzt, von: w.zeitraum.von, bis: w.zeitraum.bis, zone: c.zeitzone, linksFuer: (z) => ipsErgebnis.links({ c: crypto, basis, kunde_id: c.kunde_id, angebot_id: z.angebot_id }) });
const payload = { body: { contentType: 'html', content: '<attachment id="karte1"></attachment>' }, attachments: [{ id: 'karte1', contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: JSON.stringify(b.karte) }] };
return [{ json: { team_id: c.teams.team_id, channel_id: c.teams.channel_id, payload, zahlen: b.zahlen, speichern: b.speichern } }];
`);
	const berichtTeams = wf.node('Teams Wochenbericht senden', 'n8n-nodes-base.httpRequest', [1120, 1000], {
		method: 'POST',
		url: `=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.payload) }}',
		options: { ...VOLL, timeout: 20000 },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });

	const linksDaten = wf.code('Ergebnis-Links (Daten)', [1340, 1000], [], `
// Nur wenn die Karte in Teams angekommen ist: Hashes der neuen Links speichern.
if (Number($input.first().json.statusCode) !== 201) return [];
return ($('Wochenbericht bauen').first().json.speichern || []).map((s) => ({ json: s }));
`);
	const linksSpeichern = wf.node('Ergebnis-Links speichern', 'n8n-nodes-base.dataTable', [1560, 1000], {
		resource: 'row',
		operation: 'update',
		dataTableId: { __rl: true, mode: 'name', value: TABELLE },
		matchType: 'allConditions',
		filters: { conditions: [{ keyName: 'id', condition: 'eq', keyValue: '={{ $json.id }}' }, { keyName: 'kunde_id', condition: 'eq', keyValue: `={{ ${S}.kunde_id }}` }] },
		columns: {
			mappingMode: 'defineBelow',
			value: { ergebnis_hashes: '={{ $json.ergebnis_hashes }}' },
			matchingColumns: [],
			schema: [{ id: 'ergebnis_hashes', displayName: 'ergebnis_hashes', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true }],
		},
		options: {},
	});

	// ---------------------------------------------------------------- Gewonnen/Verloren (Webhook ips-ergebnis-<kunde_id>)
	const ergLesen = wf.tabelle('Angebot für Ergebnis lesen', [680, 1240], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['angebot_id', 'eq', "={{ $json.anfrage.gueltig ? $json.anfrage.angebot_id : '__kein_angebot__' }}"]],
	}, { alwaysOutputData: true });
	const ergPruefen = wf.code('Ergebnis prüfen', [900, 1240], ['ipsErgebnis'], `
const e = $('Einstellungen').first().json;
const z = $input.first().json || {};
const r = ipsErgebnis.antwort({ anfrage: e.anfrage, zeile: z.id === undefined ? null : z, kunde_id: e.cfg.kunde_id, jetzt: e.jetzt, zone: e.cfg.zeitzone, aufbewahrung_tage: e.cfg.aufbewahrung_tage });
return [{ json: { status: r.status, html: r.html, speichern: !!r.aenderung, aenderung: r.aenderung } }];
`);
	const ergFrage = wf.node('Ergebnis speichern?', 'n8n-nodes-base.if', [1120, 1240], {
		conditions: bedingungen([bedingung('={{ $json.speichern }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const ergDaten = wf.code('Ergebnis (Daten)', [1340, 1160], [], `
return [{ json: $('Ergebnis prüfen').first().json.aenderung }];
`);
	const ergSpeichern = wf.tabelle('Ergebnis speichern', [1560, 1160], 'update', TABELLE, {
		bedingungen: [['id', 'eq', "={{ $('Angebot für Ergebnis lesen').first().json.id }}"], ['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
	});
	const ergSeite = wf.node('Ergebnis-Seite ausliefern', 'n8n-nodes-base.respondToWebhook', [1780, 1240], {
		respondWith: 'text',
		responseBody: "={{ $('Ergebnis prüfen').first().json.html }}",
		options: { responseCode: "={{ $('Ergebnis prüfen').first().json.status }}", responseHeaders: SEITE_HEADER },
	});

	// ---------------------------------------------------------------- Verbindungen
	wf.kette(gesendet, einstellungen);
	wf.kette(stuendlich, einstellungen);
	wf.kette(einzel, einstellungen);
	wf.kette(beiFehler, einstellungen);
	wf.kette(wochen, einstellungen);
	wf.verbinde(ergebnisLink, einstellungen, 0);
	wf.verbinde(ergebnisLink, einstellungen, 1);
	wf.kette(einstellungen, weiche);
	wf.verbinde(weiche, einzeln, 0);
	wf.verbinde(weiche, faellig, 1);
	wf.verbinde(weiche, loeschen, 1);
	wf.verbinde(weiche, mailLaden, 2);
	wf.verbinde(weiche, lesen, 3);
	wf.verbinde(weiche, postfachPruefen, 1);
	wf.verbinde(weiche, fehlerMeldung, 4);
	wf.verbinde(weiche, alleLesen, 5);
	wf.kette(alleLesen, berichtBauen, berichtTeams, linksDaten, linksSpeichern);
	wf.verbinde(weiche, ergLesen, 6);
	wf.kette(ergLesen, ergPruefen, ergFrage);
	wf.verbinde(ergFrage, ergDaten, 0);
	wf.verbinde(ergFrage, ergSeite, 1);
	wf.kette(ergDaten, ergSpeichern, ergSeite);
	wf.kette(postfachPruefen, teamsPruefen, zustand, telegram);
	wf.kette(fehlerMeldung, telegram);
	wf.kette(faellig, aufteilen, einzeln);
	wf.kette(mailLaden, anhaenge, gemerkte, pruefen, merken, katBestimmen);
	wf.kette(lesen, vorbereiten, verlauf, kopfzeile, betreffSuche, antworten, entscheiden, antwortWeiche);
	wf.verbinde(antwortWeiche, abschlussDaten, 0);
	wf.verbinde(antwortWeiche, textBauen, 1);
	wf.verbinde(antwortWeiche, unzMeldung, 2);
	wf.kette(unzMeldung, unzTeams, abschlussDaten);
	wf.kette(abschlussDaten, abschluss, katBestimmen);
	wf.kette(textBauen, mailSuchen, antwortAnlegen, befuellen, meldung, teams, fortDaten, fort, katBestimmen);
	wf.kette(katBestimmen, katAnlegen, katSuchen, katBerechnen, katSetzen);
	return wf;
};
