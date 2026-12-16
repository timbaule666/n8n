'use strict';
const { Workflow, bedingung, bedingungen, codeDatei } = require('../../tools/lib/n8n');

const GRAPH = 'https://graph.microsoft.com/v1.0';
const MAIL_FELDER = [
	'id', 'internetMessageId', 'conversationId', 'subject', 'body', 'bodyPreview', 'from', 'sender', 'replyTo', 'toRecipients',
	'ccRecipients', 'receivedDateTime', 'hasAttachments', 'internetMessageHeaders', 'webLink',
].join(',');
// Technische Obergrenze für das Herunterladen; die fachlichen Limits je Kunde prüft EPA-01 (anhang_limits).
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
// Eigene Mail-Eigenschaft (Extended Property, PS_PUBLIC_STRINGS) zur Wiedererkennung gesendeter Rückfragen.
const PROP_FREIGABE = 'String {00020329-0000-0000-C000-000000000046} Name EPA-Freigabe-ID';
const AKTIONEN = ['eingang', 'entwurf_anlegen', 'entwurf_aktualisieren', 'entwurf_senden', 'verbindung_pruefen', 'entwurf_loeschen', 'kategorien_setzen', 'zustelltest_senden', 'versand_pruefen', 'teams_kanal', 'teams_chat', 'kalender_pruefen', 'kalender_eintragen', 'teams_kanal_aendern', 'teams_kanal_loeschen', 'teams_kanal_lesen', 'gesendet', 'verlauf_pruefen', 'angebot_entwurf'];
const E = "$('Bei Einzelaufruf').first().json";
const P = `{{ encodeURIComponent(${E}.postfach) }}`;

function graph(wf, name, pos, methode, url, extra = {}, optionen = {}) {
	const p = {
		method: methode,
		url,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftOutlookOAuth2Api',
		options: optionen,
	};
	if (extra.query) {
		// Query-Parameter über die Node-Option, damit OData-Filter korrekt kodiert werden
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

// Teams des Kunden (eigenes Credential je Postfach-Kopie, Tenant des Kunden). Kein automatischer Retry bei POST
// (sonst doppelte Nachrichten); Fehler kommen als Status zurück und werden vom Aufrufer protokolliert.
function teamsGraph(wf, name, pos, methode, url, body) {
	const p = {
		method: methode,
		url,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		options: { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } }, timeout: 20000 },
	};
	if (body) {
		p.sendBody = true;
		p.specifyBody = 'json';
		p.jsonBody = body;
	}
	return wf.node(name, 'n8n-nodes-base.httpRequest', pos, p, { onError: 'continueRegularOutput', alwaysOutputData: true });
}

module.exports = function () {
	const wf = new Workflow('EPA-00 Postfach (Vorlage)');

	wf.notiz('Notiz Zweck', [-120, -620], [
		'## EPA-00 Postfach (Vorlage, je Postfach eine Kopie)',
		'**Zweck:** Holt neue Mails aus dem Posteingang (Polling, Bauplan 5.1), lädt Header und Anhänge über Microsoft Graph, liest PDF-Text und bereitet Bilder für die KI auf und übergibt alles an "EPA-01 Eingang verarbeiten". Aussortierte Mails (Newsletter, Auto-Replies, Blockliste) werden danach in den Archivordner verschoben, nie gelöscht.',
		'**Trigger:** Microsoft Outlook Trigger (jede Minute, nur Posteingang). Jede Mail wird als eigene Ausführung dieses Workflows verarbeitet (Aufruf von sich selbst), damit ein Fehler nur diese eine Mail betrifft.',
		'**Einrichten:** 1) Workflow duplizieren und umbenennen (z. B. "EPA-00 Postfach anfragen@kunde.de"). 2) Im Node "Postfach festlegen" die Adresse eintragen (muss in epa_config_allgemein.postfach stehen). 3) Outlook-Credential (Microsoft Outlook OAuth2, bei Shared Mailbox mit "Use Shared Mailbox") im Trigger und in allen Graph-Nodes zuweisen. 4) Archivordner (Config: archivordner) als Ordner auf oberster Ebene im Postfach anlegen. 5) Veröffentlichen.',
		'**Postfach-Aktionen (für EPA-02/EPA-07):** entwurf_anlegen (Antwort im Thread; Vorgangs-ID nur mit betreff_mit_id im Betreff, sonst im Mailtext; Freigabe-ID als Extended Property), entwurf_aktualisieren, entwurf_senden (prüft vorher, ob der Entwurf noch existiert; sonst Suche in Gesendete Elemente: kein Doppelversand). Ab M6: verbindung_pruefen (Watchdog: Posteingang lesbar?) und entwurf_loeschen (Löschjob: nur ersetzte Entwürfe mit passender Freigabe-Kennung). kategorien_setzen: Outlook-Kategorie (z. B. "AI Geprüft") an den Kundenmails eines Vorgangs setzen oder entfernen; legt die Kategorie mit Farbe an, wenn die Berechtigung reicht. Fehler hier stören die Verarbeitung nie. zustelltest_senden (EPA-11): Kontrollmail mit Zustelltest-Betreff an das Prüfpostfach. versand_pruefen (EPA-04): Liegt der Entwurf einer offenen Freigabe schon in "Gesendete Elemente" (direkt in Outlook gesendet)? Teams des Kunden (eigenes Teams-Credential in dieser Kopie): teams_kanal (Meldung in den Kanal team_id/channel_id; liefert nachricht_id), teams_kanal_aendern (gesendete Kanal-Karte graph_id durch die Karte im Marker ersetzen, z. B. Freigabe abgelehnt), teams_kanal_loeschen (Kanal-Karte graph_id entfernen, z. B. Rückfrage verschickt), teams_kanal_lesen (letzte 50 Kanalnachrichten, zum Aufräumen doppelter Freigabe-Karten), teams_chat (Freigabe-Link im 1:1-Chat an empfaenger); kalender_pruefen (belegte Zeiten im Kalender des Postfachs, daten = { von, bis }) und kalender_eintragen (Termin anlegen, daten = Graph-Event; nur nach Klick in EPA-15); verbindung_pruefen prüft Postfach und Teams. Angebote nachfassen (eigener Ablauf, unabhängig von den Vorgängen): Jede neu gesendete Mail (Auslöser „Neue Mail in Gesendete Elemente“, Aktion gesendet) geht an EPA-17 Angebot erfassen; verlauf_pruefen (daten = { conversation_id, absender, seit }) liefert die Mails des Verlaufs und die Mails der Empfänger seit dem Angebot; angebot_entwurf legt den Nachfass-Entwurf als Antwort auf das gesendete Angebot an (daten = { an, cc }: Empfänger des Angebots, Freigabe-Kennung = angebot_id). Die ID dieser Kopie gehört in epa_config_allgemein.postfach_workflow_id.',
		'**Hinweis:** Der Trigger liefert nur die Message-ID; Header (In-Reply-To, References, Auto-Submitted, Authentication-Results) holt "Mail laden", weil der Trigger sie nicht ausgibt.',
	].join('\n'), { breite: 900, hoehe: 380 });

	// ---------------------------------------------------------------- Polling
	const trigger = wf.node('Neue Mail im Posteingang', 'n8n-nodes-base.microsoftOutlookTrigger', [0, 0], {
		pollTimes: { item: [{ mode: 'everyMinute' }] },
		authentication: 'microsoftOutlookOAuth2Api',
		event: 'messageReceived',
		output: 'fields',
		fields: ['receivedDateTime'], // Graph liefert die id immer mit; 'id' ist hier kein zulässiger Wert
		filters: { foldersToInclude: ['inbox'], readStatus: 'both' },
		options: {},
	});
	const festlegen = wf.code('Postfach festlegen', [220, 0], [], `
// Adresse des überwachten Postfachs (muss mit epa_config_allgemein.postfach übereinstimmen).
const POSTFACH = '<postfach@ihre-domain.de>';
if (!/^[^@<>\\s]+@[^@<>\\s]+\\.[A-Za-z]{2,}$/.test(POSTFACH)) throw new Error('[EPA:424:KONFIGURATIONSFEHLER:-] Im Node "Postfach festlegen" ist keine gültige Postfach-Adresse eingetragen');
return $input.all().filter((i) => i.json.id).map((i) => ({ json: { postfach: POSTFACH.toLowerCase(), graph_id: i.json.id } }));
`);
	const einzeln = wf.node('Jede Mail einzeln verarbeiten', 'n8n-nodes-base.executeWorkflow', [440, 0], {
		workflowId: { __rl: true, mode: 'id', value: '={{ $workflow.id }}' },
		workflowInputs: {
			mappingMode: 'defineBelow',
			value: { aktion: 'eingang', postfach: '={{ $json.postfach }}', graph_id: '={{ $json.graph_id }}' },
			matchingColumns: [],
			schema: ['aktion', 'postfach', 'graph_id'].map((n) => ({ id: n, displayName: n, required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false })),
			attemptToConvertTypes: false,
			convertFieldsToString: false,
		},
		mode: 'each',
		options: { waitForSubWorkflow: true },
	}, { onError: 'continueRegularOutput' });

	// ---------------------------------------------------------------- Einzelne Mail (aktion "eingang") und Postfach-Aktionen
	const start = wf.trigger('Bei Einzelaufruf', [0, 300], [
		['aktion', 'string'],
		['postfach', 'string'],
		['graph_id', 'string'],
		['internet_message_id', 'string'],
		['entwurf_id', 'string'],
		['freigabe_id', 'string'],
		['vorgangs_id', 'string'],
		['html', 'string'],
		['betreff_mit_id', 'boolean'],
		['kategorien', 'string'],
		['empfaenger', 'string'],
		['betreff', 'string'],
		['team_id', 'string'],
		['channel_id', 'string'],
		['daten', 'string'],
	]);
	const aktion = wf.node('Aktion', 'n8n-nodes-base.switch', [220, 300], {
		mode: 'rules',
		rules: {
			values: AKTIONEN.map((a) => ({
				conditions: bedingungen([bedingung("={{ $json.aktion || 'eingang' }}", { type: 'string', operation: 'equals' }, a)]),
				renameOutput: true,
				outputKey: a,
			})),
		},
		options: {},
	});
	const BASIS = `${GRAPH}/users/{{ encodeURIComponent($('Bei Einzelaufruf').first().json.postfach) }}/messages/{{ encodeURIComponent($('Bei Einzelaufruf').first().json.graph_id) }}`;
	const laden = graph(wf, 'Mail laden', [440, 300], 'GET', `=${BASIS}`, { query: { $select: MAIL_FELDER } });
	const liste = graph(wf, 'Anhänge auflisten', [660, 300], 'GET', `=${BASIS}/attachments`, { query: { $select: 'id,name,contentType,size,isInline', $top: '100' } });

	const pruefen = wf.code('Anhänge prüfen', [660, 300], [], `
const MAX = ${MAX_DOWNLOAD_BYTES};
const basis = ${JSON.stringify(GRAPH)} + '/users/' + encodeURIComponent($('Bei Einzelaufruf').first().json.postfach) + '/messages/' + encodeURIComponent($('Bei Einzelaufruf').first().json.graph_id) + '/attachments/';
const liste = ($input.first().json.value || []);
const alle = [];
const laden = [];
for (const a of liste) {
	const typ = String(a.contentType || '').toLowerCase();
	const name = String(a.name || 'Anhang');
	const datei = String(a['@odata.type'] || '').endsWith('fileAttachment');
	const art = typ === 'application/pdf' || /\\.pdf$/i.test(name) ? 'pdf' : /^image\\/(jpeg|png|gif|webp)$/.test(typ) ? 'bild' : 'sonst';
	const meta = { name, contentType: art === 'pdf' ? 'application/pdf' : typ, size: Number(a.size) || 0, isInline: a.isInline === true, status: 'ok', hinweis: null };
	if (!datei) { meta.status = 'nicht_ausgewertet'; meta.hinweis = 'Eingebettete Mail/Element wird nicht ausgelesen'; }
	else if (art === 'sonst') { meta.status = 'nicht_ausgewertet'; meta.hinweis = 'Dateityp wird nicht ausgelesen'; }
	else if (meta.size > MAX) { meta.status = 'zu_gross'; meta.hinweis = 'größer als 25 MB'; }
	alle.push(meta);
	if (meta.status === 'ok' && !meta.isInline) laden.push({ index: alle.length - 1, art, url: basis + encodeURIComponent(a.id) + '/$value' });
}
return laden.length ? laden.map((l) => ({ json: { ...l, alle } })) : [{ json: { index: null, alle } }];
`);
	const zuLaden = wf.node('Anhang zu laden?', 'n8n-nodes-base.if', [880, 300], {
		conditions: bedingungen([bedingung('={{ $json.index }}', { type: 'number', operation: 'exists', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const download = graph(wf, 'Anhang laden', [1100, 200], 'GET', '={{ $json.url }}', { node: { onError: 'continueRegularOutput', alwaysOutputData: true } },
		{ response: { response: { responseFormat: 'file', outputPropertyName: 'data' } } });
	const kodieren = wf.node('Anhang kodieren', 'n8n-nodes-base.extractFromFile', [1320, 200], {
		operation: 'binaryToPropery',
		binaryPropertyName: 'data',
		destinationKey: 'base64',
		options: { keepSource: 'both' },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });
	const pdf = wf.node('PDF lesen', 'n8n-nodes-base.extractFromFile', [1540, 200], {
		operation: 'pdf',
		binaryPropertyName: 'data',
		options: { joinPages: true, maxPages: 50 },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });

	const zusammen = wf.code('Anhänge zusammenstellen', [1760, 300], [], `
const MAX_BILD_BASE64 = 14 * 1024 * 1024; // ca. 10 MB Bild
const geprueft = $('Anhänge prüfen').all().map((i) => i.json);
const alle = (geprueft[0] && geprueft[0].alle ? geprueft[0].alle : []).map((a) => ({ ...a }));
if ($('PDF lesen').isExecuted) {
	const geladen = $('Anhang laden').all();
	const kodiert = $('Anhang kodieren').all();
	const gelesen = $('PDF lesen').all();
	geprueft.forEach((g, i) => {
		if (g.index === null || g.index === undefined) return;
		const ziel = alle[g.index];
		if (!geladen[i] || geladen[i].json.error) { ziel.status = 'defekt'; ziel.hinweis = 'Anhang konnte nicht geladen werden'; return; }
		if (g.art === 'bild') {
			const b64 = kodiert[i] && kodiert[i].json.base64;
			if (!b64) { ziel.status = 'defekt'; ziel.hinweis = 'Bild nicht lesbar'; }
			else if (b64.length > MAX_BILD_BASE64) { ziel.status = 'zu_gross'; ziel.hinweis = 'Bild zu groß für die KI-Auswertung'; }
			else ziel.bild_data_url = 'data:' + ziel.contentType + ';base64,' + b64;
		} else {
			const r = gelesen[i] && gelesen[i].json;
			if (!r || r.error) { ziel.status = 'defekt'; ziel.hinweis = 'PDF nicht lesbar (beschädigt oder verschlüsselt)'; }
			else ziel.text = typeof r.text === 'string' ? r.text : '';
		}
	});
}
return [{ json: {
	postfach: $('Bei Einzelaufruf').first().json.postfach,
	mail: $('Mail laden').first().json,
	anhaenge: alle,
} }];
`);

	const verarbeiten = wf.aufruf('Eingang verarbeiten', [1980, 300], 'EPA-01 Eingang verarbeiten', [
		['postfach', 'string', '={{ $json.postfach }}'],
		['mail', 'object', '={{ $json.mail }}'],
		['anhaenge', 'array', '={{ $json.anhaenge }}'],
		['aufrufer_execution_id', 'string', '={{ String($execution.id) }}'],
	]);
	const archivieren = wf.node('Archivieren?', 'n8n-nodes-base.if', [2200, 300], {
		conditions: bedingungen([bedingung('={{ $json.archivieren }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const ordner = graph(wf, 'Archivordner suchen', [2420, 200], 'GET', `=${GRAPH}/users/${P}/mailFolders`,
		{ query: { $filter: "=displayName eq '{{ String($json.archivordner).replace(/'/g, \"''\") }}'", $select: 'id,displayName' } });
	const ordnerId = wf.code('Ordner-ID ermitteln', [2640, 200], [], `
const name = $('Eingang verarbeiten').first().json.archivordner;
const treffer = ($input.first().json.value || []).filter((f) => f.displayName === name);
if (treffer.length !== 1) throw new Error(\`[EPA:424:KONFIGURATIONSFEHLER:\${$('Eingang verarbeiten').first().json.vorgangs_id || '-'}] Archivordner "\${name}" \${treffer.length ? 'ist mehrdeutig' : 'fehlt'} im Postfach (Ordner auf oberster Ebene anlegen)\`);
return [{ json: { ordner_id: treffer[0].id } }];
`);
	const verschieben = graph(wf, 'In Archiv verschieben', [2860, 200], 'POST', `=${BASIS}/move`, { body: '={{ JSON.stringify({ destinationId: $json.ordner_id }) }}' });

	const ergebnis = wf.code('Ergebnis melden', [3080, 300], [], `
const r = $('Eingang verarbeiten').first().json;
return [{ json: { ...r, verschoben: $('In Archiv verschieben').isExecuted } }];
`);

	// ---------------------------------------------------------------- Aktion: Antwortentwurf im Thread anlegen (Bauplan 5.4)
	const suchen = graph(wf, 'Ursprungsmail suchen', [440, 700], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: `=internetMessageId eq '{{ String(${E}.internet_message_id).replace(/'/g, "''") }}'`, $select: 'id,subject', $top: '2' },
	});
	const ursprung = wf.code('Ursprung prüfen', [660, 700], [], `
const e = $('Bei Einzelaufruf').first().json;
const treffer = $input.first().json.value || [];
if (!treffer.length) throw new Error(\`[EPA:404:NICHT_GEFUNDEN:\${e.vorgangs_id || '-'}] Ursprungsmail für den Antwortentwurf nicht im Postfach gefunden\`);
return [{ json: { id: treffer[0].id } }];
`);
	const reply = graph(wf, 'Antwortentwurf anlegen', [880, 700], 'POST', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}/createReply`, { body: '={}' });
	const befuellen = graph(wf, 'Entwurf befüllen', [1100, 700], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}`, {
		body: `={{ JSON.stringify({ subject: ${E}.betreff_mit_id !== true || String($json.subject || '').includes('[' + ${E}.vorgangs_id + ']') ? $json.subject : ($json.subject || '') + ' [' + ${E}.vorgangs_id + ']', body: { contentType: 'HTML', content: ${E}.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_FREIGABE)}, value: ${E}.freigabe_id }] }) }}`,
	});
	const entwurfMelden = wf.code('Entwurf melden', [1320, 700], [], `
const d = $input.first().json;
const an = (d.toRecipients || []).map((r) => r.emailAddress && r.emailAddress.address).filter(Boolean);
return [{ json: { entwurf_id: d.id, betreff: d.subject || '', empfaenger: an.join(', '), internet_message_id: d.internetMessageId || null, web_link: d.webLink || null } }];
`);

	// ---------------------------------------------------------------- Aktion: Entwurf aktualisieren (Freigabe mit Bearbeitung)
	const aktualisieren = graph(wf, 'Entwurfstext ersetzen', [440, 900], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}`, {
		body: `={{ JSON.stringify({ body: { contentType: 'HTML', content: ${E}.html } }) }}`,
	});
	const aktualisiert = wf.code('Aktualisierung melden', [660, 900], [], `
return [{ json: { aktualisiert: true, entwurf_id: $input.first().json.id } }];
`);

	// ---------------------------------------------------------------- Aktion: Entwurf senden, ohne Doppelversand (Bauplan 5.4, Punkt 3)
	const pruefenEntwurf = graph(wf, 'Entwurf abrufen', [440, 1100], 'GET', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}`,
		{ query: { $select: 'id,isDraft,internetMessageId' }, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const entscheiden = wf.code('Versand entscheiden', [660, 1100], [], `
const e = $('Bei Einzelaufruf').first().json;
const r = $input.first().json;
const status = Number(r.statusCode);
if (status === 200 && r.body && r.body.isDraft === true) return [{ json: { weg: 'senden', internet_message_id: r.body.internetMessageId || null } }];
if (status === 404 || (status === 200 && r.body && r.body.isDraft === false)) return [{ json: { weg: 'suchen', internet_message_id: null } }];
throw new Error(\`[EPA:\${status === 401 ? '401:AUTH_FEHLER' : status === 403 ? '403:KEINE_BERECHTIGUNG' : '502:UPSTREAM_FEHLER'}:\${e.vorgangs_id || '-'}] Entwurf nicht abrufbar (HTTP \${status})\`);
`);
	const sendenFrage = wf.node('Entwurf vorhanden?', 'n8n-nodes-base.if', [880, 1100], {
		conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, 'senden')]),
		options: {},
	});
	// Absender vor dem Versand auf die Postfach-Adresse setzen: Ein Entwurf merkt sich den Absender von seiner Anlage.
	// Wurde die Adresse des Postfachs seitdem geändert (z. B. neue Domain), ginge er sonst von der alten raus.
	// Schlägt das fehl, wird trotzdem gesendet (der Entwurf hat dann seinen bisherigen Absender).
	const absender = graph(wf, 'Absender festlegen', [990, 1000], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}`,
		{ body: `={{ JSON.stringify({ from: { emailAddress: { address: ${E}.postfach } }, sender: { emailAddress: { address: ${E}.postfach } } }) }}`, query: { $select: 'id' }, node: { onError: 'continueRegularOutput', alwaysOutputData: true } });
	// Kein automatischer Retry: Ein Timeout nach erfolgreichem Versand würde sonst als Fehler enden.
	// Stattdessen wird bei jedem Fehler in "Gesendete Elemente" nachgesehen.
	const senden = graph(wf, 'Entwurf senden', [1100, 1000], 'POST', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}/send`,
		{ node: { retryOnFail: false, onError: 'continueRegularOutput', alwaysOutputData: true } });
	const sendeErgebnis = wf.code('Sendeergebnis', [1320, 1000], [], `
const r = $input.first().json || {};
return [{ json: { bestaetigt: !r.error, internet_message_id: $('Versand entscheiden').first().json.internet_message_id } }];
`);
	const bestaetigt = wf.node('Versand bestätigt?', 'n8n-nodes-base.if', [1540, 1000], {
		conditions: bedingungen([bedingung('={{ $json.bestaetigt }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const gesendetMelden = wf.code('Gesendet melden', [1760, 900], [], `
return [{ json: { gesendet: true, bereits: false, internet_message_id: $input.first().json.internet_message_id } }];
`);
	const gesendetSuchen = graph(wf, 'In Gesendet suchen', [1760, 1180], 'GET', `=${GRAPH}/users/${P}/mailFolders/sentitems/messages`, {
		query: { $filter: `=singleValueExtendedProperties/Any(ep: ep/id eq '${PROP_FREIGABE}' and ep/value eq '{{ ${E}.freigabe_id }}')`, $select: 'id,internetMessageId' },
	});
	const gesendetPruefen = wf.code('Gesendet prüfen', [1980, 1180], [], `
const e = $('Bei Einzelaufruf').first().json;
const treffer = $input.first().json.value || [];
// Grund von Microsoft mitgeben (z. B. Konto gesperrt), damit die Alarmmeldung verständlich ist
const s = $('Entwurf senden').isExecuted ? ($('Entwurf senden').first().json || {}) : {};
const grund = s.error ? String(s.error.description || s.error.message || '').replace(/\\s+/g, ' ').slice(0, 200) : '';
if (!treffer.length) throw new Error(\`[EPA:502:UPSTREAM_FEHLER:\${e.vorgangs_id || '-'}] Rückfrage nicht gesendet: \${grund ? 'Microsoft meldet: ' + grund : 'Entwurf fehlt bzw. Versand fehlgeschlagen'} (nicht in Gesendete Elemente)\`);
return [{ json: { gesendet: true, bereits: true, internet_message_id: treffer[0].internetMessageId || null } }];
`);

	// ---------------------------------------------------------------- Aktion: Verbindung prüfen (Watchdog, M6)
	const posteingang = graph(wf, 'Posteingang prüfen', [440, 1400], 'GET', `=${GRAPH}/users/${P}/mailFolders/inbox`,
		{ query: { $select: 'id' }, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const teamsKonto = teamsGraph(wf, 'Teams prüfen', [660, 1400], 'GET', `${GRAPH}/me?$select=id`);
	const verbindung = wf.code('Verbindung melden', [880, 1400], [], `
const st = (r) => Number((r || {}).statusCode) || null;
const grund = (r) => (r && r.error) ? String(r.error.message || r.error).slice(0, 120) : (r && r.body && r.body.error ? String(r.body.error.code || r.body.error.message || '').slice(0, 120) : '');
const p = $('Posteingang prüfen').first().json || {};
const t = $input.first().json || {};
const status = st(p);
const tStatus = st(t);
return [{ json: { ok: status === 200, status, meldung: status === 200 ? '' : grund(p), teams_ok: tStatus === 200 && !t.error, teams_status: tStatus, teams_meldung: tStatus === 200 ? '' : grund(t) } }];
`);

	// ---------------------------------------------------------------- Aktion: Teams-Meldung in den Kanal des Kunden
	// Meldung als Adaptive Card (aus dem HTML gebaut); eine fertige Karte per Marker <!--EPA_KARTE:base64--> hat Vorrang.
	// Nimmt Teams die Karte nicht an, geht die bisherige Textnachricht als Rückfall raus.
	const kanalPruefen = wf.code('Kanalmeldung prüfen', [440, 2400], [], codeDatei('postfach-kanalmeldung-pruefen.js'));
	const markerKarte = wf.code('Marker-Karte', [550, 2400], [], codeDatei('postfach-marker-karte.js'));
	const kanalSenden = teamsGraph(wf, 'Kanalmeldung senden', [660, 2400], 'POST',
		`=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages`,
		'={{ JSON.stringify($json.payload) }}');
	const kanalKarteOk = wf.node('Kanal-Karte zugestellt?', 'n8n-nodes-base.if', [770, 2400], {
		conditions: { ...bedingungen([bedingung("={{ !$('Kanalmeldung prüfen').first().json.mit_karte || Number($json.statusCode) === 201 }}", { type: 'boolean', operation: 'true', singleValue: true })]), options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 } },
		options: {},
	});
	const kanalText = teamsGraph(wf, 'Kanal-Text senden', [880, 2540], 'POST',
		`=${GRAPH}/teams/{{ encodeURIComponent($('Kanalmeldung prüfen').first().json.team_id) }}/channels/{{ encodeURIComponent($('Kanalmeldung prüfen').first().json.channel_id) }}/messages`,
		"={{ JSON.stringify({ body: { contentType: 'html', content: $('Kanalmeldung prüfen').first().json.html } }) }}");
	const kanalMelden = wf.code('Kanalmeldung melden', [990, 2400], [], codeDatei('postfach-kanalmeldung-melden.js'));

	// ---------------------------------------------------------------- Aktion: Kanal-Karte ändern (Freigabe erledigt)
	// Ersetzt eine bereits gesendete Karte (graph_id = Nachrichten-ID) durch die Karte im Marker. Microsoft antwortet mit 204.
	const aendernPruefen = wf.code('Kartenänderung prüfen', [440, 2300], [], codeDatei('postfach-kartenaenderung-pruefen.js'));
	const aendern = teamsGraph(wf, 'Kanal-Karte ändern', [660, 2300], 'PATCH',
		`=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages/{{ encodeURIComponent($json.nachricht_id) }}`,
		'={{ JSON.stringify($json.payload) }}');
	const aendernMelden = wf.code('Kartenänderung melden', [880, 2300], [], `
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
const ok = (status === 204 || status === 200) && !r.error;
return [{ json: { geaendert: ok, status, meldung: ok ? '' : String(r.error ? (r.error.message || r.error) : ((r.body && r.body.error && (r.body.error.code + ': ' + r.body.error.message)) || 'HTTP ' + status)).slice(0, 200) } }];
`);

	// ---------------------------------------------------------------- Aktion: Kanal-Karte entfernen (Rückfrage verschickt)
	const loeschPruefen = wf.code('Kartenlöschung prüfen', [440, 2100], [], codeDatei('postfach-kartenloeschung-pruefen.js'));
	const loeschen = teamsGraph(wf, 'Kanal-Karte entfernen', [660, 2100], 'POST',
		`=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages/{{ encodeURIComponent($json.nachricht_id) }}/softDelete`);
	const loeschMelden = wf.code('Kartenlöschung melden', [880, 2100], [], `
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
const ok = (status === 204 || status === 200) && !r.error;
return [{ json: { geloescht: ok, status, meldung: ok ? '' : String(r.error ? (r.error.message || r.error) : ((r.body && r.body.error && (r.body.error.code + ': ' + r.body.error.message)) || 'HTTP ' + status)).slice(0, 200) } }];
`);

	// ---------------------------------------------------------------- Aktion: Kanal lesen (Aufräumen von Freigabe-Karten)
	const lesenPruefen = wf.code('Kanallesen prüfen', [440, 2000], [], codeDatei('postfach-kanal-lesen-pruefen.js'));
	const kanalLesen = teamsGraph(wf, 'Kanalnachrichten lesen', [660, 2000], 'GET',
		`=${GRAPH}/teams/{{ encodeURIComponent($json.team_id) }}/channels/{{ encodeURIComponent($json.channel_id) }}/messages?$top=50`);
	const lesenMelden = wf.code('Kanalnachrichten melden', [880, 2000], [], `
const r = $input.first().json || {};
const ok = Number(r.statusCode) === 200 && !r.error;
// Nur Kennung, Löschstatus und Kartentext (für die Zuordnung zum Vorgang); nichts davon wird gespeichert.
const nachrichten = ok ? ((r.body && r.body.value) || []).map((m) => ({ id: m.id, geloescht: m.deletedDateTime || null,
	text: ((m.attachments || []).map((a) => String(a.content || '')).join(' ') + ' ' + String((m.body || {}).content || '')).slice(0, 4000) })) : [];
return [{ json: { ok, nachrichten, meldung: ok ? '' : String((r.body && r.body.error && r.body.error.code) || r.error || 'HTTP ' + r.statusCode).slice(0, 200) } }];
`);

	// ---------------------------------------------------------------- Aktion: Freigabe-Link im 1:1-Teams-Chat
	// Chat zwischen dem Konto dieses Credentials (Agent) und dem Freigeber; beide im Tenant des Kunden.
	const chatPruefen = wf.code('Chat-Empfänger prüfen', [440, 2600], [], codeDatei('postfach-chat-empfaenger-pruefen.js'));
	const chatIch = teamsGraph(wf, 'Teams-Konto lesen', [660, 2600], 'GET', `${GRAPH}/me?$select=id`);
	const chatOeffnen = teamsGraph(wf, 'Chat öffnen', [880, 2600], 'POST', `${GRAPH}/chats`, `={{ JSON.stringify({ chatType: 'oneOnOne', members: [
  { '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], 'user@odata.bind': ${JSON.stringify(GRAPH)} + "/users('" + (($json.body || {}).id || 'unbekannt') + "')" },
  { '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], 'user@odata.bind': ${JSON.stringify(GRAPH)} + "/users('" + $('Chat-Empfänger prüfen').first().json.empfaenger.replace(/'/g, "''") + "')" }
] }) }}`);
	const chatSenden = teamsGraph(wf, 'Chat-Nachricht senden', [1100, 2600], 'POST', `=${GRAPH}/chats/{{ encodeURIComponent(($json.body || {}).id || 'unbekannt') }}/messages`,
		"={{ JSON.stringify($('Chat-Empfänger prüfen').first().json.payload) }}");
	// Ja, wenn die Karte ankam (201) oder keine Karte verlangt war; sonst geht die Textnachricht als Rückfall raus.
	const chatKarteOk = wf.node('Karte zugestellt?', 'n8n-nodes-base.if', [1210, 2600], {
		conditions: bedingungen([bedingung("={{ !$('Chat-Empfänger prüfen').first().json.mit_karte || Number($json.statusCode) === 201 }}", { type: 'boolean', operation: 'true', singleValue: true }, '')]),
		options: {},
	});
	const chatText = teamsGraph(wf, 'Text-Nachricht senden', [1320, 2740], 'POST',
		`=${GRAPH}/chats/{{ encodeURIComponent((($('Chat öffnen').first().json.body) || {}).id || 'unbekannt') }}/messages`,
		"={{ JSON.stringify({ body: { contentType: 'html', content: $('Chat-Empfänger prüfen').first().json.html } }) }}");
	const chatMelden = wf.code('Chat melden', [1430, 2600], [], codeDatei('postfach-chat-melden.js'));

	// ---------------------------------------------------------------- Aktion: Zustelltest senden (EPA-11)
	// Kontrollmail an das Prüfpostfach des Betreibers. Nur mit Zustelltest-Betreff, kein freier Versand; ohne Ablage
	// in "Gesendete Elemente" und ohne automatischen Retry (sonst doppelte Testmails).
	const testPruefen = wf.code('Testmail prüfen', [440, 2000], ['zustelltest'], `
const e = $('Bei Einzelaufruf').first().json;
const r = zustelltest.sendenErlaubt({ empfaenger: e.empfaenger, betreff: e.betreff });
if (!r.ok) throw new Error('[EPA:400:UNGUELTIGES_FORMAT:-] Zustelltest abgelehnt: ' + r.grund);
return [{ json: { empfaenger: e.empfaenger, betreff: e.betreff } }];
`);
	const testSenden = graph(wf, 'Testmail senden', [660, 2000], 'POST', `=${GRAPH}/users/${P}/sendMail`,
		{ body: "={{ JSON.stringify({ message: { subject: $json.betreff, body: { contentType: 'Text', content: 'Automatischer Zustelltest des Email Process Agent. Bitte nicht beantworten.' }, toRecipients: [{ emailAddress: { address: $json.empfaenger } }] }, saveToSentItems: false }) }}", node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'text' } } });
	const testMelden = wf.code('Testmail melden', [880, 2000], [], `
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
let meldung = '';
if (status !== 202) { try { const b = JSON.parse(r.body || '{}'); meldung = String((b.error && (b.error.code + ': ' + b.error.message)) || '').slice(0, 200); } catch (err) { meldung = String(r.body || '').slice(0, 200); } }
return [{ json: { gesendet: status === 202, status, meldung } }];
`);

	// ---------------------------------------------------------------- Aktion: Kalender prüfen / Termin eintragen (Terminanfragen)
	// Nur der Kalender dieses Postfachs. Lesen liefert nur Zeiten und Status (keine Betreffe); eingetragen wird nur auf
	// ausdrücklichen Klick im Team (EPA-15). transactionId (= Termin-ID) verhindert doppelte Termine.
	const D = `JSON.parse(${E}.daten || '{}')`;
	const kalLesen = graph(wf, 'Kalender lesen', [440, 2800], 'GET', `=${GRAPH}/users/${P}/calendarView`,
		{ query: { startDateTime: `={{ ${D}.von }}`, endDateTime: `={{ ${D}.bis }}`, $select: 'start,end,showAs,isCancelled,isAllDay', $top: '200' }, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } }, timeout: 20000 });
	const kalMelden = wf.code('Kalender melden', [660, 2800], [], `
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
if (status !== 200) return [{ json: { ok: false, status, meldung: String((r.body && r.body.error && (r.body.error.code || r.body.error.message)) || 'keine Antwort').slice(0, 160) } }];
const ereignisse = ((r.body && r.body.value) || []).map((e) => ({ start: e.start, end: e.end, showAs: e.showAs, isCancelled: e.isCancelled === true, isAllDay: e.isAllDay === true }));
return [{ json: { ok: true, status, ereignisse, mehr: Boolean(r.body && r.body['@odata.nextLink']) } }];
`);
	const kalAnlegen = graph(wf, 'Termin anlegen', [440, 3000], 'POST', `=${GRAPH}/users/${P}/events`,
		{ body: `={{ ${E}.daten }}`, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } }, timeout: 20000 });
	const kalAngelegt = wf.code('Termin melden', [660, 3000], [], `
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
if (status !== 201 && status !== 200) return [{ json: { ok: false, status, meldung: String((r.body && r.body.error && (r.body.error.code || r.body.error.message)) || 'keine Antwort').slice(0, 160) } }];
return [{ json: { ok: true, status, event_id: (r.body && r.body.id) || null, link: (r.body && r.body.webLink) || null } }];
`);

	// ---------------------------------------------------------------- Aktion: Versand prüfen (EPA-04)
	// Wurde der Entwurf einer offenen Freigabe direkt in Outlook gesendet? Erkennung über die Freigabe-Kennung, die der
	// Entwurf beim Anlegen bekommt und die Outlook beim Senden in "Gesendete Elemente" mitnimmt. Nur lesen, nie senden.
	const versandSuchen = graph(wf, 'Gesendete Elemente durchsuchen', [440, 2200], 'GET', `=${GRAPH}/users/${P}/mailFolders/sentitems/messages`,
		{ query: { $filter: `=singleValueExtendedProperties/Any(ep: ep/id eq '${PROP_FREIGABE}' and ep/value eq '{{ ${E}.freigabe_id }}')`, $select: 'id,internetMessageId,sentDateTime' }, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const versandMelden = wf.code('Versandprüfung melden', [660, 2200], [], `
const e = $('Bei Einzelaufruf').first().json;
if (!/^F-[0-9a-f-]{8,}$/i.test(String(e.freigabe_id || ''))) throw new Error('[EPA:400:UNGUELTIGES_FORMAT:' + (e.vorgangs_id || '-') + '] versand_pruefen braucht eine Freigabe-ID');
const r = $input.first().json || {};
const status = Number(r.statusCode) || null;
if (status !== 200) return [{ json: { ok: false, gesendet: false, status, meldung: String((r.body && r.body.error && (r.body.error.code || r.body.error.message)) || '').slice(0, 120) } }];
const t = (r.body && r.body.value) || [];
return [{ json: { ok: true, gesendet: t.length > 0, internet_message_id: t.length ? t[0].internetMessageId || null : null, gesendet_am: t.length ? t[0].sentDateTime || null : null } }];
`);

	// ---------------------------------------------------------------- Aktion: ersetzten Entwurf löschen (Löschjob, M6)
	// Nur löschen, was nachweislich ein Entwurf mit genau dieser Freigabe-Kennung ist. DELETE verschiebt in "Gelöschte Elemente".
	const entwurfLesen = graph(wf, 'Entwurf zum Löschen abrufen', [440, 1600], 'GET', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}`,
		{ query: { $select: 'id,isDraft', $expand: `singleValueExtendedProperties($filter=id eq '${PROP_FREIGABE}')` }, node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const loeschPruefung = wf.code('Löschen prüfen', [660, 1600], ['loeschen'], `
const e = $('Bei Einzelaufruf').first().json;
return [{ json: loeschen.entwurfPruefen($input.first().json, e.freigabe_id, ${JSON.stringify(PROP_FREIGABE)}) }];
`);
	const loeschenFrage = wf.node('Entwurf löschen?', 'n8n-nodes-base.if', [880, 1600], {
		conditions: bedingungen([bedingung('={{ $json.loeschen }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const entwurfWeg = graph(wf, 'Entwurf löschen', [1100, 1540], 'DELETE', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(${E}.entwurf_id) }}`);
	const geloescht = wf.code('Löschung melden', [1320, 1600], [], `
const p = $('Löschen prüfen').first().json;
return [{ json: { geloescht: p.loeschen, erledigt: p.erledigt, grund: p.grund } }];
`);

	// ---------------------------------------------------------------- Aktion: Outlook-Kategorien setzen (Status-Markierung)
	// Fehler (z. B. fehlende Berechtigung für masterCategories) führen nie zum Abbruch: Markierungen sind Komfort.
	const katAuftrag = wf.code('Kategorie-Auftrag lesen', [440, 1800], [], `
const e = $('Bei Einzelaufruf').first().json;
let a = {};
try { a = JSON.parse(e.kategorien || '{}'); } catch (err) { a = {}; }
const plan = a.plan || {};
const ids = Array.isArray(a.ids) ? a.ids.filter((x) => typeof x === 'string' && x).slice(0, 50) : [];
return [{ json: { plan, ids, anlegen: plan.aktion === 'setzen' && Boolean(plan.farbe) } }];
`);
	const masterLesen = graph(wf, 'Kategorien des Postfachs lesen', [660, 1800], 'GET', `=${GRAPH}/users/${P}/outlook/masterCategories`,
		{ node: { retryOnFail: false } }, { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const masterPlan = wf.code('Kategorie anlegen?', [880, 1800], [], `
const a = $('Kategorie-Auftrag lesen').first().json;
const r = $input.first().json || {};
const vorhanden = Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value.map((c) => c.displayName) : null;
// Nur anlegen, wenn die Liste lesbar war und die Kategorie fehlt (sonst bleibt die vorhandene Farbe des Kunden).
const anlegen = a.anlegen && vorhanden !== null && !vorhanden.includes(a.plan.name);
return [{ json: { anlegen, lesbar: vorhanden !== null } }];
`);
	const masterFrage = wf.node('Kategorie fehlt?', 'n8n-nodes-base.if', [1100, 1800], {
		conditions: bedingungen([bedingung('={{ $json.anlegen }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const masterAnlegen = graph(wf, 'Kategorie anlegen', [1320, 1740], 'POST', `=${GRAPH}/users/${P}/outlook/masterCategories`,
		{ body: "={{ JSON.stringify({ displayName: $('Kategorie-Auftrag lesen').first().json.plan.name, color: $('Kategorie-Auftrag lesen').first().json.plan.farbe }) }}", node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const katMails = wf.code('Mails des Vorgangs', [1540, 1800], [], `
const a = $('Kategorie-Auftrag lesen').first().json;
return a.ids.map((id) => ({ json: { internet_message_id: id } }));
`);
	const katSuchen = graph(wf, 'Mail für Kategorie suchen', [1760, 1800], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "=internetMessageId eq '{{ String($json.internet_message_id).replace(/'/g, \"''\") }}'", $select: 'id,categories,from', $top: '5' },
		node: { retryOnFail: false },
	}, { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const katBerechnen = wf.code('Kategorien berechnen', [1980, 1800], ['kategorien'], `
const a = $('Kategorie-Auftrag lesen').first().json;
const postfach = String($('Bei Einzelaufruf').first().json.postfach || '').toLowerCase();
const out = [];
for (const it of $input.all()) {
	const r = it.json || {};
	if (Number(r.statusCode) !== 200 || !r.body) continue;
	for (const m of r.body.value || []) {
		const von = String((m.from && m.from.emailAddress && m.from.emailAddress.address) || '').toLowerCase();
		if (von === postfach) continue; // eigene Rückfragen nicht markieren
		const neu = kategorien.neueKategorien(m.categories, a.plan);
		if (neu) out.push({ json: { graph_id: m.id, categories: neu } });
	}
}
return out;
`);
	const katSetzen = graph(wf, 'Kategorien schreiben', [2200, 1800], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.graph_id) }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: { retryOnFail: false } },
		{ response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const katMelden = wf.code('Kategorien melden', [2420, 1800], [], `
const r = $input.all().map((i) => Number(i.json.statusCode));
return [{ json: { geaendert: r.filter((s) => s === 200).length, fehler: r.filter((s) => s !== 200).length, kategorie_lesbar: $('Kategorie anlegen?').first().json.lesbar } }];
`);

	// ---------------------------------------------------------------- Angebote nachfassen: gesendete Mails melden
	// Jede neu gesendete Mail geht an EPA-17. Dort wird geprüft, ob es ein Angebot an Externe und das erste im Mailverlauf ist.
	// Gelesen wird nur der neue Teil der Mail (uniqueBody), die Empfänger und die Freigabe-Kennung (Mails des Agenten).
	const gesendetTrigger = wf.node('Neue Mail in Gesendete Elemente', 'n8n-nodes-base.microsoftOutlookTrigger', [0, -300], {
		pollTimes: { item: [{ mode: 'everyMinute' }] },
		authentication: 'microsoftOutlookOAuth2Api',
		event: 'messageReceived',
		output: 'fields',
		fields: ['receivedDateTime'],
		filters: { foldersToInclude: ['sentitems'], readStatus: 'both' },
		options: {},
	});
	const gesendetFestlegen = wf.code('Gesendet festlegen', [220, -300], [], `
// Adresse des überwachten Postfachs (wie im Node "Postfach festlegen").
const POSTFACH = '<postfach@ihre-domain.de>';
if (!/^[^@<>\\s]+@[^@<>\\s]+\\.[A-Za-z]{2,}$/.test(POSTFACH)) throw new Error('[EPA:424:KONFIGURATIONSFEHLER:-] Im Node "Gesendet festlegen" ist keine gültige Postfach-Adresse eingetragen');
return $input.all().filter((i) => i.json.id).map((i) => ({ json: { postfach: POSTFACH.toLowerCase(), graph_id: i.json.id } }));
`);
	const gesendetEinzeln = wf.node('Jede gesendete Mail einzeln', 'n8n-nodes-base.executeWorkflow', [440, -300], {
		workflowId: { __rl: true, mode: 'id', value: '={{ $workflow.id }}' },
		workflowInputs: {
			mappingMode: 'defineBelow',
			value: { aktion: 'gesendet', postfach: '={{ $json.postfach }}', graph_id: '={{ $json.graph_id }}' },
			matchingColumns: [],
			schema: ['aktion', 'postfach', 'graph_id'].map((n) => ({ id: n, displayName: n, required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false })),
			attemptToConvertTypes: false,
			convertFieldsToString: false,
		},
		mode: 'each',
		options: { waitForSubWorkflow: true },
	}, { onError: 'continueRegularOutput' });
	const gesendetLaden = graph(wf, 'Gesendete Mail laden', [440, 2600], 'GET', `=${BASIS}`, {
		query: { $select: 'id,internetMessageId,conversationId,subject,uniqueBody,toRecipients,ccRecipients,sentDateTime,isDraft,hasAttachments', $expand: `singleValueExtendedProperties($filter=id eq '${PROP_FREIGABE}')` },
	});
	const gesendetAnhaenge = graph(wf, 'Gesendete Anhänge auflisten', [660, 2600], 'GET', `=${BASIS}/attachments`,
		{ query: { $select: 'name', $top: '50' }, node: { onError: 'continueRegularOutput', alwaysOutputData: true } });
	const angebotErfassen = wf.aufruf('Angebot erfassen', [880, 2600], 'EPA-17 Angebot erfassen', [
		['postfach', 'string', "={{ $('Bei Einzelaufruf').first().json.postfach }}"],
		['mail', 'object', "={{ $('Gesendete Mail laden').first().json }}"],
		['anhaenge', 'array', "={{ ($json.value || []).map((a) => ({ name: String(a.name || '') })) }}"],
	]);
	// ---------------------------------------------------------------- Angebote nachfassen: kam nach dem Angebot eine Antwort?
	// daten = { conversation_id, absender: [Adressen der Empfänger des Angebots], seit }. Gelesen werden die Mails des
	// Mailverlaufs und die Mails der Empfänger seit dem Angebot (auch in einem neuen Verlauf). Der zweite Abruf ist eine
	// Ergänzung: schlägt er fehl, zählt nur der Mailverlauf.
	const verlaufVorbereiten = wf.code('Verlauf vorbereiten', [440, 2800], [], `
const e = $('Bei Einzelaufruf').first().json;
let d = {};
try { d = JSON.parse(e.daten || '{}') || {}; } catch (x) { d = {}; }
const q = (s) => String(s || '').replace(/'/g, "''");
const seit = Number.isFinite(new Date(d.seit).getTime()) ? new Date(d.seit).toISOString() : new Date(0).toISOString();
const absender = (Array.isArray(d.absender) ? d.absender : []).map((a) => String(a || '').trim().toLowerCase()).filter((a) => /^[^@\\s']+@[^@\\s']+$/.test(a)).slice(0, 10);
const von = absender.length ? absender.map((a) => "from/emailAddress/address eq '" + q(a) + "'").join(' or ') : "from/emailAddress/address eq 'niemand@example.invalid'";
return [{ json: { filter_verlauf: "conversationId eq '" + q(d.conversation_id) + "'", filter_absender: 'receivedDateTime ge ' + seit + ' and (' + von + ')' } }];
`);
	const verlaufLesen = graph(wf, 'Verlauf lesen', [660, 2800], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter_verlauf }}', $select: 'from,receivedDateTime,isDraft', $top: '100' },
		node: { retryOnFail: false },
	}, { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const absenderLesen = graph(wf, 'Empfänger-Antworten lesen', [880, 2800], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Verlauf vorbereiten').first().json.filter_absender }}", $select: 'from,receivedDateTime,isDraft', $top: '50' },
		node: { retryOnFail: false, executeOnce: true },
	}, { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } });
	const verlaufMelden = wf.code('Verlauf melden', [1100, 2800], [], `
const lesen = (r) => {
	const status = Number(r && r.statusCode) || null;
	const ok = status === 200 && r.body && Array.isArray(r.body.value);
	return { ok, status, liste: ok ? r.body.value.map((m) => ({ from: m.from || null, receivedDateTime: m.receivedDateTime || null, isDraft: m.isDraft === true })) : [], fehler: ok ? '' : String((r && r.body && r.body.error && (r.body.error.code || r.body.error.message)) || (r && r.error && r.error.message) || '').slice(0, 160) };
};
const v = lesen($('Verlauf lesen').first().json || {});
const a = lesen($input.first().json || {});
return [{ json: { ok: v.ok, status: v.status, nachrichten: [...v.liste, ...a.liste], absender_geprueft: a.ok, meldung: v.ok ? (a.ok ? '' : 'Empfänger-Antworten nicht lesbar: ' + a.fehler) : v.fehler } }];
`);

	// ---------------------------------------------------------------- Angebote nachfassen: Nachfass-Entwurf als Antwort auf das gesendete Angebot
	// Eine normale Antwort auf eine gesendete Mail ginge an das eigene Postfach. Deshalb werden die Empfänger des Angebots
	// (daten = { an, cc }) ausdrücklich gesetzt. Der Entwurf trägt die Freigabe-Kennung (angebot_id).
	const angebotSuchen = graph(wf, 'Angebot-Mail suchen', [440, 3000], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: `=internetMessageId eq '{{ String(${E}.internet_message_id).replace(/'/g, "''") }}'`, $select: 'id,subject', $top: '2' },
	});
	const angebotPruefen = wf.code('Angebot-Mail prüfen', [660, 3000], [], `
const e = $('Bei Einzelaufruf').first().json;
const treffer = $input.first().json.value || [];
if (!treffer.length) throw new Error('[EPA:404:NICHT_GEFUNDEN:-] Gesendetes Angebot für den Nachfass-Entwurf nicht im Postfach gefunden');
let d = {};
try { d = JSON.parse(e.daten || '{}') || {}; } catch (x) { d = {}; }
const liste = (x) => (Array.isArray(x) ? x : []).map((a) => String(a || '').trim().toLowerCase()).filter((a) => /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$/i.test(a)).slice(0, 20).map((a) => ({ emailAddress: { address: a } }));
const an = liste(d.an);
const cc = liste(d.cc);
if (!an.length && !cc.length) throw new Error('[EPA:400:UNGUELTIGES_FORMAT:-] Keine Empfänger für den Nachfass-Entwurf');
return [{ json: { id: treffer[0].id, an: an.length ? an : cc, cc: an.length ? cc : [] } }];
`);
	const angebotAntwort = graph(wf, 'Nachfass-Antwort anlegen', [880, 3000], 'POST', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}/createReply`, { body: '={}' });
	const angebotBefuellen = graph(wf, 'Nachfass-Entwurf befüllen', [1100, 3000], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id) }}`, {
		body: `={{ JSON.stringify({ toRecipients: $('Angebot-Mail prüfen').first().json.an, ccRecipients: $('Angebot-Mail prüfen').first().json.cc, body: { contentType: 'HTML', content: ${E}.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_FREIGABE)}, value: ${E}.freigabe_id }] }) }}`,
	});
	const angebotMelden = wf.code('Nachfass-Entwurf melden', [1320, 3000], [], `
const d = $input.first().json;
return [{ json: { entwurf_id: d.id, betreff: d.subject || '', web_link: d.webLink || null } }];
`);

	wf.kette(gesendetTrigger, gesendetFestlegen, gesendetEinzeln);
	wf.verbinde(aktion, gesendetLaden, 16);
	wf.kette(gesendetLaden, gesendetAnhaenge, angebotErfassen);
	wf.verbinde(aktion, verlaufVorbereiten, 17);
	wf.kette(verlaufVorbereiten, verlaufLesen, absenderLesen, verlaufMelden);
	wf.verbinde(aktion, angebotSuchen, 18);
	wf.kette(angebotSuchen, angebotPruefen, angebotAntwort, angebotBefuellen, angebotMelden);
	wf.kette(trigger, festlegen, einzeln);
	wf.verbinde(aktion, katAuftrag, 6);
	wf.kette(katAuftrag, masterLesen, masterPlan, masterFrage);
	wf.verbinde(masterFrage, masterAnlegen, 0);
	wf.verbinde(masterFrage, katMails, 1);
	wf.kette(masterAnlegen, katMails);
	wf.kette(katMails, katSuchen, katBerechnen, katSetzen, katMelden);
	wf.kette(start, aktion);
	wf.verbinde(aktion, laden, 0);
	wf.verbinde(aktion, suchen, 1);
	wf.verbinde(aktion, aktualisieren, 2);
	wf.verbinde(aktion, pruefenEntwurf, 3);
	wf.verbinde(aktion, posteingang, 4);
	wf.verbinde(aktion, entwurfLesen, 5);
	wf.kette(posteingang, teamsKonto, verbindung);
	wf.verbinde(aktion, kanalPruefen, 9);
	wf.kette(kanalPruefen, markerKarte, kanalSenden, kanalKarteOk);
	wf.verbinde(kanalKarteOk, kanalMelden, 0);
	wf.verbinde(kanalKarteOk, kanalText, 1);
	wf.kette(kanalText, kanalMelden);
	wf.verbinde(aktion, aendernPruefen, 13);
	wf.kette(aendernPruefen, aendern, aendernMelden);
	wf.verbinde(aktion, loeschPruefen, 14);
	wf.kette(loeschPruefen, loeschen, loeschMelden);
	wf.verbinde(aktion, lesenPruefen, 15);
	wf.kette(lesenPruefen, kanalLesen, lesenMelden);
	wf.verbinde(aktion, chatPruefen, 10);
	wf.kette(chatPruefen, chatIch, chatOeffnen, chatSenden, chatKarteOk);
	wf.verbinde(chatKarteOk, chatMelden, 0);
	wf.verbinde(chatKarteOk, chatText, 1);
	wf.kette(chatText, chatMelden);
	wf.verbinde(aktion, testPruefen, 7);
	wf.kette(testPruefen, testSenden, testMelden);
	wf.verbinde(aktion, versandSuchen, 8);
	wf.verbinde(aktion, kalLesen, 11);
	wf.kette(kalLesen, kalMelden);
	wf.verbinde(aktion, kalAnlegen, 12);
	wf.kette(kalAnlegen, kalAngelegt);
	wf.kette(versandSuchen, versandMelden);
	wf.kette(entwurfLesen, loeschPruefung, loeschenFrage);
	wf.verbinde(loeschenFrage, entwurfWeg, 0);
	wf.verbinde(loeschenFrage, geloescht, 1);
	wf.kette(entwurfWeg, geloescht);
	wf.kette(suchen, ursprung, reply, befuellen, entwurfMelden);
	wf.kette(aktualisieren, aktualisiert);
	wf.kette(pruefenEntwurf, entscheiden, sendenFrage);
	wf.verbinde(sendenFrage, absender, 0);
	wf.kette(absender, senden);
	wf.verbinde(sendenFrage, gesendetSuchen, 1);
	wf.kette(senden, sendeErgebnis, bestaetigt);
	wf.verbinde(bestaetigt, gesendetMelden, 0);
	wf.verbinde(bestaetigt, gesendetSuchen, 1);
	wf.kette(gesendetSuchen, gesendetPruefen);
	wf.kette(laden, liste, pruefen, zuLaden);
	wf.verbinde(zuLaden, download, 0);
	wf.verbinde(zuLaden, zusammen, 1);
	wf.kette(download, kodieren, pdf, zusammen);
	wf.kette(zusammen, verarbeiten, archivieren);
	wf.verbinde(archivieren, ordner, 0);
	wf.verbinde(archivieren, ergebnis, 1);
	wf.kette(ordner, ordnerId, verschieben, ergebnis);
	return wf;
};
