'use strict';
// Handwerk-Agent: Vorlage für die Kunden-Kopien ("Handwerk-Agent – <kunde_id>").
// Jede Kopie ist Node für Node gleich; je Kunde ändern sich nur kunde_id (Node "Einstellungen") und die Zugänge.
// Eigene Zeitpläne, Config bei jedem Lauf aus dem zentralen Google Sheet. Es wird nie gesendet – nur Entwürfe.
const { Workflow, bedingung, bedingungen } = require('../tools/lib/n8n');

const NAME = 'Handwerk-Agent – Vorlage';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const OPENAI = 'https://api.openai.com/v1/chat/completions';
const K = "$('Kunde laden').first().json";
const S = `${K}.cfg`;
const P = `{{ encodeURIComponent(${S}.postfach) }}`;
const TABELLE = 'hb_vorgaenge';
const PROP_HB = 'String {00020329-0000-0000-C000-000000000046} Name HB-Vorgang-ID';
const WEICHE_WEG = "{{ $json.weg === 'speichern' && $json.aenderung && $json.aenderung.status === 'beantwortet' ? 'bestaetigen' : $json.weg }}";
const VOLL = { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } };
const TEXT_BODY = { 'Prefer': 'outlook.body-content-type="text"' };

// Der Block in "Einstellungen". Das Verteil-Werkzeug übernimmt beim Update die Werte der Kopie (kunde_id, sheet_id).
const EINSTELLUNGEN = `// ===== Je Kunde: nur hier ändern =====
const KUNDE = {
	kunde_id: '<kunde-id>',      // Kürzel wie im Sheet (Blatt Kunden, Überschrift "# Kunde: <kunde-id>")
};
// ===== Gleich für alle Kopien =====
const ALLE = {
	sheet_id: '<sheet-id>',      // ID des Google Sheets "Handwerk-Agent Config" (aus der URL …/d/<ID>/edit)
	ki_modell: 'gpt-4o-mini',    // OpenAI-Modell für das Auslesen der Anfragen
};
// ===== Ende =====`;

function graph(wf, name, pos, methode, url, extra = {}, optionen = {}) {
	const p = { method: methode, url, authentication: 'predefinedCredentialType', nodeCredentialType: 'microsoftOutlookOAuth2Api', options: { timeout: 30000, ...optionen } };
	if (extra.query) {
		p.sendQuery = true;
		p.specifyQuery = 'keypair';
		p.queryParameters = { parameters: Object.entries(extra.query).map(([n, value]) => ({ name: n, value })) };
	}
	if (extra.headers) {
		p.sendHeaders = true;
		p.specifyHeaders = 'keypair';
		p.headerParameters = { parameters: Object.entries(extra.headers).map(([n, value]) => ({ name: n, value })) };
	}
	if (extra.body) {
		p.sendBody = true;
		p.specifyBody = 'json';
		p.jsonBody = extra.body;
	}
	return wf.node(name, 'n8n-nodes-base.httpRequest', pos, p, { ...Workflow.retry(), ...(extra.node || {}) });
}

function weiche(wf, name, pos, feld, wege, fallback) {
	return wf.node(name, 'n8n-nodes-base.switch', pos, {
		mode: 'rules',
		rules: {
			values: wege.map(([wert, ausgang]) => ({
				conditions: bedingungen([bedingung(feld.startsWith('{{') ? `=${feld}` : `={{ $json.${feld} }}`, { type: 'string', operation: 'equals' }, wert)]),
				renameOutput: true,
				outputKey: ausgang || wert,
			})),
		},
		options: fallback ? { fallbackOutput: 'extra', renameFallbackOutput: fallback } : {},
	});
}

module.exports = function () {
	const wf = new Workflow(NAME);
	wf.settings.timezone = 'Europe/Berlin';
	// Ausführungsdaten enthalten Mailinhalte: erfolgreiche Läufe nicht speichern (Fehler schon).
	wf.settings.saveDataSuccessExecution = 'none';

	wf.notiz('Notiz Zweck', [-160, -980], [
		'## Handwerk-Agent (je Kunde eine Kopie)',
		'**Zweck:** Anfragen & Angebote für Handwerk und Bau (SHK, Elektro, Dachdecker, Metallbau, Fensterbau, Trockenbau). Einstellungen und Regeln kommen bei **jedem Lauf** aus dem Google Sheet „Handwerk-Agent Config“ (eigener Abschnitt im Blatt Kunden + Regeln des Gewerks). Es wird **nie** gesendet – nur Entwürfe in Outlook. **Aktiv: nein** im Sheet → die Kopie beendet sich sofort.',
		'**Alle 10 Minuten – Mails:** Posteingang seit dem letzten Lauf → Anfrage? (KI ohne Tools; Mailinhalt gilt als nicht vertrauenswürdig) → Angaben auslesen → gehört die Arbeit eindeutig zu einem anderen Gewerk: **kein Entwurf**, nur Label (Ausnahmen als „Hinweis“ ins Sheet); fehlt eine Pflichtangabe: **Rückfrage-Entwurf** (Fragen aus dem Sheet, höchstens 3), sonst **Antwort-Entwurf**. Antwortet der Kunde auf die Rückfrage, wird die Anfrage neu ausgewertet. Gesendete Elemente → Angebot? (Wörter aus „Angebot erkennen“) → zum Nachfassen merken.',
		'**Stündlich 6–19 Uhr – Nachfassen:** alle offenen Angebote → Antwort gekommen (Verlauf, Kopfzeile, Betreff, Empfänger)? → Antwort da: „beantwortet“ + **Bestätigungs-Entwurf** auf die Kundenantwort (auch vor der Frist) → erst nach der Frist ohne Antwort: **Nachfass-Entwurf** mit Nachfass-Satz aus dem Sheet. Unzustellbar → Vorgang beendet. Fristen in Werktagen (Feiertage, Bundesland, freie Tage) oder Kalendertagen.',
		'**Neue Kopie (≈ 15 Min.):** 1) Abschnitt im Sheet anlegen. 2) Vorlage duplizieren, Name „Handwerk-Agent – <kunde_id>“, im Node „Einstellungen“ kunde_id eintragen. 3) Outlook-Credential in allen Graph-Nodes, OpenAI-Credential in „KI fragen“, Google-Sheets-Credential in „Config lesen“. 4) Settings → Error Workflow: „Handwerk-Agent – Fehleralarm“. 5) Testmail schicken, veröffentlichen.',
		'**Fehler:** jeder Abbruch geht an den Fehler-Workflow → Telegram (erste Zeile = Firmenname). Die Tabelle hb_vorgaenge teilen sich alle Kopien (Spalte kunde_id).',
		'**Logik (Repo handwerk-agent/):** src/config.js (Sheet), src/agent.js (Einordnen, KI, Entwurf), src/angebote.js + src/ipsVerlauf.js (Antwort-Erkennung, Nachfass-Text), src/ipsAngebot.js + src/fristen.js (Werktage, Feiertage, „gültig bis“). Nicht hier bearbeiten, sondern im Repo.',
	].join('\n'), { breite: 1040, hoehe: 480 });

	// ---------------------------------------------------------------- Zeitpläne, Einstellungen, Config
	const takt = wf.node('Alle 10 Minuten', 'n8n-nodes-base.scheduleTrigger', [0, 0], {
		rule: { interval: [{ field: 'minutes', minutesInterval: 10 }] },
	});
	const stuendlich = wf.node('Stündlich', 'n8n-nodes-base.scheduleTrigger', [0, 200], {
		rule: { interval: [{ field: 'cronExpression', expression: '15 6-19 * * *' }] },
	});
	const einstellungen = wf.code('Einstellungen', [220, 100], [], `
${EINSTELLUNGEN}

const fehler = [];
if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(String(KUNDE.kunde_id))) fehler.push('kunde_id');
if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(ALLE.sheet_id))) fehler.push('sheet_id');
if (fehler.length) throw new Error('Node "Einstellungen" unvollständig: ' + fehler.join(', '));
const lief = (n) => { try { return $(n).isExecuted; } catch (x) { return false; } };
return [{ json: { aufgabe: lief('Stündlich') ? 'nachfassen' : 'mails', kunde_id: KUNDE.kunde_id, sheet_id: ALLE.sheet_id, modell: ALLE.ki_modell, jetzt: new Date().toISOString() } }];
`);
	const config = wf.node('Config lesen', 'n8n-nodes-base.httpRequest', [440, 100], {
		method: 'GET',
		url: `=${SHEETS}/{{ encodeURIComponent($json.sheet_id) }}/values:batchGet?ranges=Regeln!A1:B3000&ranges=Kunden!A1:B3000&valueRenderOption=FORMATTED_VALUE`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'googleSheetsOAuth2Api',
		options: { ...VOLL, timeout: 20000 },
	}, Workflow.retry());
	const kunde = wf.code('Kunde laden', [660, 100], ['config', 'agent'], `
const e = $('Einstellungen').first().json;
const r = $input.first().json || {};
if (Number(r.statusCode) !== 200 || !r.body || !Array.isArray(r.body.valueRanges)) {
	const s = Number(r.statusCode);
	throw new Error('Config-Sheet nicht lesbar (HTTP ' + (s || 'keine Antwort') + ')' + (s === 401 || s === 403 ? ' – Google-Sheets-Zugang oder Freigabe prüfen' : ''));
}
const c = config.laden((r.body.valueRanges[0] || {}).values || [], (r.body.valueRanges[1] || {}).values || []);
const k = agent.kundeLaden(c, e.kunde_id);
// Aktiv: nein → Lauf endet hier ohne Meldung.
if (!k.aktiv) return [];
const seit = agent.seitFuer($getWorkflowStaticData('global'), e.jetzt);
return [{ json: { aufgabe: e.aufgabe, cfg: k.cfg, jetzt: e.jetzt, seit, modell: e.modell } }];
`);
	const aufgabe = weiche(wf, 'Was ist zu tun?', [880, 100], 'aufgabe', [['mails'], ['nachfassen']]);

	// ================================================================ Mails (alle 10 Minuten)
	const eingang = graph(wf, 'Posteingang lesen', [1120, -400], 'GET', `=${GRAPH}/users/${P}/mailFolders/inbox/messages`, {
		query: {
			$filter: `=receivedDateTime ge {{ ${K}.seit }}`,
			$select: 'id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,isDraft,body,categories',
			$orderby: 'receivedDateTime asc',
			$top: '200',
		},
		headers: TEXT_BODY,
		node: { executeOnce: true },
	});
	const gesendet = graph(wf, 'Gesendete lesen', [1340, -400], 'GET', `=${GRAPH}/users/${P}/mailFolders/sentitems/messages`, {
		query: {
			$filter: `=sentDateTime ge {{ ${K}.seit }}`,
			$select: 'id,internetMessageId,conversationId,subject,toRecipients,ccRecipients,sentDateTime,isDraft,uniqueBody,hasAttachments,categories',
			$expand: `attachments($select=name),singleValueExtendedProperties($filter=id eq '${PROP_HB}')`,
			$top: '100',
		},
		headers: TEXT_BODY,
		node: { executeOnce: true },
	});
	const vorgaenge = wf.tabelle('Vorgänge lesen', [1560, -400], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const einordnen = wf.code('Mails einordnen', [1780, -400], ['agent', 'angebote', 'fristen', 'ipsAngebot'], `
const e = ${K};
const c = e.cfg;
const crypto = require('crypto');
const r = agent.einordnen({
	eingang: $('Posteingang lesen').first().json.value || [],
	gesendet: $('Gesendete lesen').first().json.value || [],
	vorgaenge: $input.all().map((i) => i.json),
	cfg: c,
	jetzt: e.jetzt,
	neueId: () => 'V-' + crypto.randomUUID(),
});
// Angebote: Frist bis zum Nachfassen (Werktage/Kalendertage, früher bei "gültig bis" im Angebot).
const mails = new Map(($('Gesendete lesen').first().json.value || []).map((m) => [m.internetMessageId || m.id, m]));
const angebotsZeilen = r.angebote.map((z) => {
	const m = mails.get(z.message_id) || {};
	const d = ipsAngebot.details({ betreff: z.betreff, inhalt: (m.uniqueBody && m.uniqueBody.content) || '', gesendet_am: z.gesendet_am, zone: c.zeitzone });
	const f = ipsAngebot.frist({ start: z.gesendet_am, tage: c.angebote.tage, cfg: c, gueltig_bis: d.gueltig_bis, betrag: d.betrag, faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	const zeile = { ...z, faellig_am: f.faellig_am, betrag: d.betrag, gueltig_bis: d.gueltig_bis || '' };
	for (const k of Object.keys(zeile)) if (zeile[k] === '' || zeile[k] === null || zeile[k] === undefined) delete zeile[k];
	return { json: zeile };
});
const items = [...angebotsZeilen, ...r.anfragen.map((a) => ({ json: { typ: 'mail', mail: a.mail, vorher: a.vorher } }))];
// Nichts Neues: ein leeres Item, damit die Schleife endet und der Zeitpunkt gemerkt wird.
return items.length ? items : [{ json: { typ: 'leer' } }];
`);
	const jeMail = wf.node('Je Mail', 'n8n-nodes-base.splitInBatches', [2000, -400], { batchSize: 1, options: {} });
	const welcheMail = weiche(wf, 'Anfrage oder Angebot?', [2220, -320], 'typ', [['angebot'], ['mail', 'anfrage']], 'nichts');
	const angebotMerken = wf.tabelle('Angebot merken', [2460, -560], 'insert', TABELLE);
	const angebotLabel = wf.code('Angebot-Label', [2680, -560], ['labels'], `
const m = ($('Gesendete lesen').first().json.value || []).find((x) => (x.internetMessageId || x.id) === $('Je Mail').first().json.message_id) || {};
return [{ json: { id: String(m.id || ''), categories: labels.kategorien(${S}, m.categories, ['angebot_offen']) } }];
`);
	const angebotMarkieren = graph(wf, 'Angebot markieren', [2900, -560], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id || 'angebot-nicht-gefunden') }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: { retryOnFail: false } }, VOLL);
	const merken = wf.code('Zeitpunkt merken', [2220, -620], ['agent'], `
// Erst wenn alle Mails dieses Laufs bearbeitet sind: der nächste Lauf sieht ab dem Start dieses Laufs.
// (Bricht der Lauf vorher ab, versucht es der nächste Lauf mit denselben Mails noch einmal.)
agent.seitMerken($getWorkflowStaticData('global'), ${K}.jetzt);
return [{ json: { fertig: true } }];
`);

	// ---------------------------------------------------------------- je Anfrage: KI, Entwurf, speichern
	const auftrag = wf.code('KI-Auftrag bauen', [2460, -300], ['agent'], `
const e = ${K};
const a = $('Je Mail').first().json;
return [{ json: { body: agent.kiAuftrag({ cfg: e.cfg, mail: a.mail, vorher: a.vorher, modell: e.modell }) } }];
`);
	const ki = wf.node('KI fragen', 'n8n-nodes-base.httpRequest', [2680, -300], {
		method: 'POST',
		url: OPENAI,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'openAiApi',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.body) }}',
		options: { ...VOLL, timeout: 60000 },
	}, Workflow.retry());
	const kiPruefen = wf.code('KI-Antwort prüfen', [2900, -300], ['agent', 'labels'], `
const e = ${K};
const a = $('Je Mail').first().json;
const k = agent.kiErgebnis($input.first().json, e.cfg);
const vorgang_id = a.vorher ? String(a.vorher.vorgang_id) : 'V-' + require('crypto').randomUUID();
const kategorien = (schluessel) => labels.kategorien(e.cfg, a.mail.categories, schluessel);
// KI unsicher (verweigert): kein Entwurf, Label „Bitte prüfen“.
if (!k.ist_anfrage && k.unsicher) {
	const d = { art: agent.ANFRAGE_STATUS.PRUEFEN, fragen: [], fehlende_pflicht: [], fehlende_optional: [] };
	return [{ json: { anfrage: false, weg: 'markieren', ki: k, e: d, vorgang_id, labels: kategorien(labels.anfrage({ pruefen: true })) } }];
}
if (!k.ist_anfrage) return [{ json: { anfrage: false, weg: 'nichts' } }];
const d = agent.entwurf({ cfg: e.cfg, ki: k, absender_name: a.mail.from && a.mail.from.emailAddress && a.mail.from.emailAddress.name, mail_text: agent.mailText(a.mail), vorher: a.vorher });
// Fremdes Gewerk: kein Entwurf, Labels „Fremdes Gewerk“ + „Bitte prüfen“. Sonst Entwurf (Rückfrage/Antwort) + Label, ggf. mit „Dringend“ (höchstens 2 Labels).
const weg = d.art === agent.ANFRAGE_STATUS.FREMD ? 'markieren' : 'entwurf';
if (weg === 'markieren') d.passendes_gewerk = k.passendes_gewerk;
return [{ json: { anfrage: true, weg, ki: k, e: d, vorgang_id, labels: kategorien(labels.anfrage({ art: d.art, dringend: k.dringend })) } }];
`);
	const istAnfrage = weiche(wf, 'Anfrage?', [3120, -300], 'weg', [['entwurf'], ['markieren']], 'nichts');
	const antwortAnlegen = graph(wf, 'Antwort-Entwurf anlegen', [3340, -380], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($('Je Mail').first().json.mail.id) }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } }, VOLL);
	const entwurfBefuellen = graph(wf, 'Antwort-Entwurf befüllen', [3560, -380], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.id) || 'entwurf-fehlt') }}`, {
			body: `={{ JSON.stringify({ body: { contentType: 'HTML', content: $('KI-Antwort prüfen').first().json.e.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_HB)}, value: $('KI-Antwort prüfen').first().json.vorgang_id }] }) }}`,
			node: { retryOnFail: false },
		}, VOLL);
	const anfrageDaten = wf.code('Anfrage (Daten)', [3780, -380], ['agent'], `
const e = ${K};
const a = $('Je Mail').first().json;
const p = $('KI-Antwort prüfen').first().json;
const angelegt = $('Antwort-Entwurf anlegen').first().json || {};
const befuellt = $input.first().json || {};
// Entwurf nicht angelegt: Lauf abbrechen (Fehler-Alarm); der nächste Lauf versucht die Mail erneut.
if (Number(angelegt.statusCode) !== 201) throw new Error('Antwort-Entwurf konnte nicht angelegt werden (HTTP ' + (Number(angelegt.statusCode) || 'keine Antwort') + ')');
if (Number(befuellt.statusCode) !== 200) throw new Error('Antwort-Entwurf konnte nicht befüllt werden (HTTP ' + (Number(befuellt.statusCode) || 'keine Antwort') + ')');
const z = agent.anfrageZeile({ cfg: e.cfg, mail: a.mail, vorher: a.vorher, e: p.e, entwurf_id: String(angelegt.body.id), jetzt: e.jetzt, vorgang_id: p.vorgang_id, dringend: !!(p.ki && p.ki.dringend) });
for (const k of Object.keys(z)) if (z[k] === '' && ['faellig_am', 'erledigt_am', 'loeschen_ab'].includes(k)) delete z[k];
return [{ json: z }];
`);
	const mailMarkieren = graph(wf, 'Anfrage markieren', [4000, -300], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($('Je Mail').first().json.mail.id) }}`,
		{ body: "={{ JSON.stringify({ categories: $('KI-Antwort prüfen').first().json.labels }) }}", node: { retryOnFail: false } }, VOLL);
	const anfrageZeile = wf.code('Anfrage (Zeile)', [4220, -300], ['agent'], `
const e = ${K};
const a = $('Je Mail').first().json;
const p = $('KI-Antwort prüfen').first().json;
const m = $input.first().json || {};
// Mit Entwurf: Zeile aus „Anfrage (Daten)“; nur Label (fremdes Gewerk / bitte prüfen): Zeile ohne Entwurf.
const z = p.weg === 'entwurf'
	? { ...$('Anfrage (Daten)').first().json }
	: agent.anfrageZeile({ cfg: e.cfg, mail: a.mail, vorher: a.vorher, e: p.e, entwurf_id: '', jetzt: e.jetzt, vorgang_id: p.vorgang_id, dringend: !!(p.ki && p.ki.dringend) });
for (const k of Object.keys(z)) if (z[k] === '' && ['faellig_am', 'erledigt_am', 'loeschen_ab'].includes(k)) delete z[k];
// Label nicht gesetzt: kein Abbruch (der Entwurf ist schon da), aber im Vorgang vermerkt.
if (Number(m.statusCode) !== 200) z.grund = (String(z.grund || '') + ' (label: HTTP ' + (Number(m.statusCode) || 'keine Antwort') + ')').trim().slice(0, 200);
return [{ json: z }];
`);
	const anfrageSpeichern = wf.tabelle('Anfrage speichern', [4440, -300], 'upsert', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['typ', 'eq', 'anfrage'], ['conversation_id', 'eq', "={{ $json.conversation_id || '__kein_verlauf__' }}"]],
	});
	// Verlauf aufräumen: ältere Mails verlieren ihre Anfrage-Labels, im Verlauf steht nur der aktuelle Stand.
	const verlaufLesen = graph(wf, 'Verlauf-Labels lesen', [4660, -300], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ \"conversationId eq '\" + String($('Je Mail').first().json.mail.conversationId || 'kein-verlauf').replace(/'/g, \"''\") + \"'\" }}", $select: 'id,categories', $top: '50' },
		node: { retryOnFail: false, executeOnce: true },
	}, VOLL);
	const verlaufZiele = wf.code('Verlauf-Labels Ziele', [4880, -300], ['labels'], `
const r = $input.first().json || {};
const mails = Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value : [];
const ziele = labels.verlaufZiele(${S}, mails, String($('Je Mail').first().json.mail.id || ''));
// Mindestens ein Item, damit die Schleife weiterläuft (ohne Ziel: Aufruf ins Leere, ohne Wirkung).
return (ziele.length ? ziele : [{ id: '', categories: [] }]).map((json) => ({ json }));
`);
	const verlaufSetzen = graph(wf, 'Verlauf-Labels setzen', [5100, -300], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id || 'keine-mail') }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: { retryOnFail: false } }, VOLL);

	// ================================================================ Nachfassen (stündlich)
	const loeschen = wf.tabelle('Alte Vorgänge löschen', [1120, 300], 'deleteRows', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['loeschen_ab', 'lt', `={{ ${K}.jetzt }}`]],
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });
	// Alle offenen Angebote: eine Kundenantwort wird schon vor der Frist erkannt (beantwortet), nachgefasst wird erst nach der Frist.
	const faellig = wf.tabelle('Offene Angebote lesen', [1340, 300], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['typ', 'eq', 'angebot'], ['status', 'eq', 'offen']],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const aufteilen = wf.code('Offene aufteilen', [1560, 300], [], `
// Höchstens 30 je Lauf: zuerst die fälligen (älteste Frist zuerst), dann die am längsten nicht geprüften.
const jetzt = new Date(${K}.jetzt).getTime();
const faellig = (z) => z.faellig_am && new Date(z.faellig_am).getTime() <= jetzt;
return $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined && z.vorgang_id && z.status === 'offen')
	.sort((a, b) => {
		if (faellig(a) !== faellig(b)) return faellig(a) ? -1 : 1;
		if (faellig(a)) return String(a.faellig_am).localeCompare(String(b.faellig_am));
		return String(a.geprueft_am || '').localeCompare(String(b.geprueft_am || ''));
	}).slice(0, 30)
	.map((z) => ({ json: z }));
`);
	const jeAngebot = wf.node('Je Angebot', 'n8n-nodes-base.splitInBatches', [1780, 300], { batchSize: 1, options: {} });
	const vorbereiten = wf.code('Antwortsuche vorbereiten', [2000, 380], ['angebote', 'ipsVerlauf'], `
const z = $('Je Angebot').first().json;
const e = angebote.empfaengerLesen(z);
const q = (s) => String(s || '').replace(/'/g, "''");
const seit = new Date(z.gesendet_am).toISOString();
const absender = [...e.an, ...e.cc].map((r) => String(r.adresse || '').toLowerCase()).filter((x) => /^[^@\\s']+@[^@\\s']+$/.test(x)).slice(0, 10);
const von = absender.length ? absender.map((x) => "from/emailAddress/address eq '" + q(x) + "'").join(' or ') : "from/emailAddress/address eq 'niemand@example.invalid'";
// Antworten außerhalb des Verlaufs: per In-Reply-To-Kopfzeile und per Betreff (Angebotsnummer bzw. Kern-Betreff).
const kopf = ipsVerlauf.kopfzeilenFilter(z.message_id) || "singleValueExtendedProperties/any(ep: ep/id eq 'String 0x1042' and ep/value eq 'keine-id@example.invalid')";
const wort = ipsVerlauf.suchbegriff(z.betreff);
return [{ json: { filter_verlauf: "conversationId eq '" + q(z.conversation_id) + "'", filter_absender: 'receivedDateTime ge ' + seit + ' and (' + von + ')', filter_kopfzeile: kopf, suche_betreff: wort ? '"subject:' + wort + '"' : '', empfaenger: absender } }];
`);
	const lesenOpt = { retryOnFail: false, executeOnce: true };
	const verlauf = graph(wf, 'Verlauf lesen', [2220, 380], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter_verlauf }}', $select: 'id,from,receivedDateTime,sentDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients,categories', $top: '100' },
		node: lesenOpt,
	}, VOLL);
	const kopfzeile = graph(wf, 'Antworten per Kopfzeile lesen', [2440, 380], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_kopfzeile }}", $select: 'id,from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients,categories', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const betreffSuche = graph(wf, 'Betreff-Suche lesen', [2660, 380], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $search: "={{ $('Antwortsuche vorbereiten').first().json.suche_betreff || '\"subject:keinsuchbegriffvorhanden\"' }}", $select: 'id,from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients,categories', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const antworten = graph(wf, 'Empfänger-Antworten lesen', [2880, 380], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_absender }}", $select: 'id,from,receivedDateTime,isDraft,subject,bodyPreview,categories', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const entscheiden = wf.code('Entscheiden', [3100, 380], ['angebote', 'fristen', 'ipsAngebot', 'ipsVerlauf'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const jetzt = ${K}.jetzt;
const lesen = (r) => (Number(r && r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value : null);
const v = lesen($('Verlauf lesen').first().json);
// Verlauf nicht lesbar: lieber nichts tun als ungeprüft nachfassen; der nächste Lauf versucht es erneut.
if (!v) return [{ json: { weg: 'nichts', grund: 'verlauf_nicht_lesbar' } }];
const a = lesen($input.first().json) || [];
const optional = (n) => { try { return lesen($(n).first().json) || []; } catch (x) { return []; } };
const vorb = $('Antwortsuche vorbereiten').first().json || {};
const t = ipsVerlauf.treffer({ betreff: z.betreff, empfaenger: vorb.empfaenger || [], postfach: c.postfach, kopfzeile: optional('Antworten per Kopfzeile lesen'), betreffSuche: optional('Betreff-Suche lesen') });
const auswerten = (messages) => angebote.verlaufAuswerten({ messages, postfach: c.postfach, seit: z.gesendet_am });
const m = ipsVerlauf.zusammenfuehren({ quellen: { verlauf: v, kopfzeile: t.kopfzeile, empfaenger: a, betreff: t.betreff }, auswerten });
// Echte Antwort = Mail von außerhalb der Firma (keine Abwesenheitsnotiz, keine Unzustellbar-Meldung, kein Kollege).
const r = auswerten(m.messages);
const d = angebote.entscheiden({ zeile: z, angebote: c.angebote, jetzt, beantwortet: r.antwort });
if (d.weg === 'beantwortet') return [{ json: { weg: 'speichern', aenderung: { status: angebote.STATUS.BEANTWORTET, grund: 'antwort über ' + m.antwort_ueber, ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
if (r.unzustellbar) return [{ json: { weg: 'speichern', aenderung: { status: angebote.STATUS.BEENDET, grund: 'unzustellbar', ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
if (d.weg !== 'nachfassen') return [{ json: { weg: 'nichts', grund: d.grund } }];
// Ein Mitarbeiter hat schon selbst nachgefasst: Frist ab dieser Mail neu rechnen.
if (r.letzteEigene) {
	const neu = ipsAngebot.faellig(r.letzteEigene, ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage), c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	if (new Date(neu).getTime() > new Date(jetzt).getTime()) return [{ json: { weg: 'speichern', aenderung: { faellig_am: neu, grund: 'selbst nachgefasst' } } }];
}
return [{ json: { weg: 'nachfassen', nr: Number(z.nachfass_nr || 0) + 1 } }];
`);
	// Beantwortet → eigener Ausgang „bestaetigen“ (Bestätigungs-Entwurf); „Entscheiden“ selbst bleibt unverändert.
	const antwortWeiche = weiche(wf, 'Antwort gekommen?', [3320, 380], WEICHE_WEG, [['speichern'], ['nachfassen'], ['bestaetigen']], 'nichts');

	// ---------------------------------------------------------------- Nachfass-Entwurf
	const textBauen = wf.code('Nachfass-Text bauen', [3540, 480], ['angebote', 'entwurf', 'ipsAngebot', 'agent'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const e = angebote.empfaengerLesen(z);
const erster = e.an[0] || e.cc[0] || {};
const gueltig = ipsAngebot.gueltigSatz({ gueltig_bis: z.gueltig_bis, jetzt: ${K}.jetzt, sprache: c.sprache, anrede_stil: c.anrede_stil, zone: c.zeitzone });
const zusatz = [gueltig, agent.nachfassZusatz(c)].filter(Boolean).join(' ');
const t = angebote.nachfassText({ config: c, name: erster.name || '', gesendet_am: z.gesendet_am, zone: c.zeitzone, referenz: '', nr: $('Entscheiden').first().json.nr, entwurf, zusatz });
const liste = (x) => x.map((r) => String(r.adresse || '').trim().toLowerCase()).filter((a) => /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$/i.test(a)).slice(0, 20).map((a) => ({ emailAddress: { address: a } }));
const an = liste(e.an);
const cc = liste(e.cc);
return [{ json: { html: t.html, an: an.length ? an : cc, cc: an.length ? cc : [], filter: "internetMessageId eq '" + String(z.message_id).replace(/'/g, "''") + "'" } }];
`);
	const mailSuchen = graph(wf, 'Angebot-Mail suchen', [3760, 480], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter }}', $select: 'id,subject,categories', $top: '2' },
		node: { retryOnFail: false },
	}, VOLL);
	const nfAnlegen = graph(wf, 'Nachfass-Entwurf anlegen', [3980, 480], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.value && $json.body.value[0] && $json.body.value[0].id) || 'angebot-nicht-gefunden') }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } }, VOLL);
	const nfBefuellen = graph(wf, 'Nachfass-Entwurf befüllen', [4200, 480], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.id) || 'entwurf-fehlt') }}`, {
		body: `={{ JSON.stringify({ toRecipients: $('Nachfass-Text bauen').first().json.an, ccRecipients: $('Nachfass-Text bauen').first().json.cc, body: { contentType: 'HTML', content: $('Nachfass-Text bauen').first().json.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_HB)}, value: $('Je Angebot').first().json.vorgang_id }] }) }}`,
		node: { retryOnFail: false },
	}, VOLL);
	const nfDaten = wf.code('Nachfassen (Daten)', [4420, 480], ['angebote', 'fristen', 'ipsAngebot'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const jetzt = ${K}.jetzt;
const gesucht = $('Angebot-Mail suchen').first().json || {};
const angelegt = $('Nachfass-Entwurf anlegen').first().json || {};
const befuellt = $input.first().json || {};
// Angebots-Mail gibt es nicht mehr (gelöscht/verschoben): Vorgang beenden statt jede Stunde erneut zu suchen.
if (Number(gesucht.statusCode) === 200 && !(gesucht.body && Array.isArray(gesucht.body.value) && gesucht.body.value.length)) {
	return [{ json: { status: angebote.STATUS.BEENDET, grund: 'angebots-mail nicht gefunden', ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } }];
}
// Technischer Fehler: Lauf abbrechen (Fehler-Alarm); der nächste Lauf versucht es erneut.
for (const [was, r, soll] of [['Angebots-Mail suchen', gesucht, 200], ['Nachfass-Entwurf anlegen', angelegt, 201], ['Nachfass-Entwurf befüllen', befuellt, 200]]) {
	if (Number(r.statusCode) !== soll) throw new Error(was + ' fehlgeschlagen (HTTP ' + (Number(r.statusCode) || 'keine Antwort') + ')');
}
const tage = ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage);
const n = angebote.nachNachfassen({ zeile: z, angebote: { ...c.angebote, tage }, cfg: c, jetzt, entwurf_id: String(angelegt.body.id), aufbewahrung_tage: c.aufbewahrung_tage });
if (n.faellig_am) n.faellig_am = ipsAngebot.faellig(jetzt, tage, c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
return [{ json: { ...n, grund: 'nachgefasst' } }];
`);
	// ---------------------------------------------------------------- Bestätigungs-Entwurf (Kunde hat aufs Angebot geantwortet)
	const bstText = wf.code('Bestätigung bauen', [3540, 680], ['angebote', 'entwurf'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const e = angebote.empfaengerLesen(z);
const lesen = (n) => { try { const r = $(n).first().json; return Number(r && r.statusCode) === 200 && r.body && Array.isArray(r.body.value) ? r.body.value : []; } catch (x) { return []; } };
// Kundenantwort suchen: Verlauf, Kopfzeile, Empfänger; aus der Betreff-Suche nur Mails von einem Empfänger des Angebots.
const empf = new Set([...e.an, ...e.cc].map((r) => r.adresse));
const vonEmpfaenger = (m) => empf.has(String((m.from && m.from.emailAddress && m.from.emailAddress.address) || '').trim().toLowerCase());
const messages = [...lesen('Verlauf lesen'), ...lesen('Antworten per Kopfzeile lesen'), ...lesen('Empfänger-Antworten lesen'), ...lesen('Betreff-Suche lesen').filter(vonEmpfaenger)];
const k = angebote.kundenAntwort({ messages, postfach: c.postfach, seit: z.gesendet_am }) || {};
// Anrede: der Name, an den das Angebot ging (der Anzeigename der Antwort ist oft nicht der Kunde selbst).
const erster = e.an.find((r) => r.adresse === k.adresse) || e.an[0] || e.cc[0] || {};
const t = angebote.bestaetigungText({ config: c, name: erster.name || k.name || '', gesendet_am: z.gesendet_am, zone: c.zeitzone, entwurf });
return [{ json: { html: t.html, antwort_id: String(k.id || ''), antwort_kategorien: k.categories || [] } }];
`);
	const bstAnlegen = graph(wf, 'Bestätigung anlegen', [3760, 680], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.antwort_id || 'antwort-fehlt') }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } }, VOLL);
	const bstBefuellen = graph(wf, 'Bestätigung befüllen', [3980, 680], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.id) || 'entwurf-fehlt') }}`, {
		body: `={{ JSON.stringify({ body: { contentType: 'HTML', content: $('Bestätigung bauen').first().json.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_HB)}, value: $('Je Angebot').first().json.vorgang_id }] }) }}`,
		node: { retryOnFail: false },
	}, VOLL);
	const bstDaten = wf.code('Bestätigung (Daten)', [4200, 680], [], `
const d = $('Entscheiden').first().json;
const angelegt = $('Bestätigung anlegen').first().json || {};
const befuellt = $input.first().json || {};
// Keine Antwort-Mail mit ID gefunden: als beantwortet speichern, nur ohne Entwurf.
if (!$('Bestätigung bauen').first().json.antwort_id) return [{ json: { ...d.aenderung, grund: d.aenderung.grund + ' (bestätigung: keine antwort-mail-id)' } }];
// Kundenantwort gibt es nicht mehr (gelöscht/verschoben): trotzdem als beantwortet speichern, nur ohne Entwurf.
if (Number(angelegt.statusCode) === 404) return [{ json: { ...d.aenderung, grund: d.aenderung.grund + ' (bestätigung: antwort-mail nicht gefunden)' } }];
// Technischer Fehler: Lauf abbrechen (Fehler-Alarm); das Angebot bleibt offen, der nächste Lauf versucht es erneut.
for (const [was, r, soll] of [['Bestätigung anlegen', angelegt, 201], ['Bestätigung befüllen', befuellt, 200]]) {
	if (Number(r.statusCode) !== soll) throw new Error(was + ' fehlgeschlagen (HTTP ' + (Number(r.statusCode) || 'keine Antwort') + ')');
}
return [{ json: { ...d.aenderung, entwurf_id: String(angelegt.body.id), art: 'bestaetigung', grund: d.aenderung.grund + ', bestätigung als entwurf' } }];
`);
	const aenderung = wf.code('Änderung (Daten)', [4640, 300], [], `
// Änderung aus dem Zweig, der in dieser Runde gelaufen ist (beantwortet + Bestätigung / beantwortet / selbst nachgefasst / unzustellbar / nachgefasst /
// noch nicht fällig). Immer mit Prüfzeitpunkt: die am längsten nicht geprüften offenen Angebote kommen im nächsten Lauf zuerst dran.
const d = $('Entscheiden').first().json;
const geprueft_am = new Date(${K}.jetzt).toISOString();
if (d.weg === 'nachfassen') return [{ json: { ...$('Nachfassen (Daten)').first().json, geprueft_am } }];
if (d.weg === 'speichern' && d.aenderung && d.aenderung.status === 'beantwortet') return [{ json: { ...$('Bestätigung (Daten)').first().json, geprueft_am } }];
if (d.weg === 'speichern') return [{ json: { ...d.aenderung, geprueft_am } }];
return [{ json: { geprueft_am } }];
`);
	const aktualisieren = wf.tabelle('Vorgang aktualisieren', [4860, 300], 'update', TABELLE, {
		bedingungen: [['id', 'eq', "={{ $('Je Angebot').first().json.id }}"], ['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
	});
	// ---------------------------------------------------------------- Label des Angebots (beantwortet / nachgefasst / unzustellbar)
	const labelWahl = wf.code('Angebot-Label wählen', [5080, 300], ['labels'], `
const d = $('Entscheiden').first().json;
const a = $('Änderung (Daten)').first().json;
const label = labels.angebot({ status: a.status, grund: a.grund, nachgefasst: d.weg === 'nachfassen' && a.grund === 'nachgefasst' });
return [{ json: { label, filter: "internetMessageId eq '" + String($('Je Angebot').first().json.message_id).replace(/'/g, "''") + "'" } }];
`);
	const labelNoetig = wf.node('Label setzen?', 'n8n-nodes-base.if', [5300, 300], {
		conditions: bedingungen([bedingung('={{ $json.label }}', { type: 'string', operation: 'notEmpty', singleValue: true })]),
		options: {},
	});
	const labelSuchen = graph(wf, 'Angebot-Mail für Label suchen', [5520, 220], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter }}', $select: 'id,categories', $top: '1' },
		node: { retryOnFail: false },
	}, VOLL);
	const labelZiele = wf.code('Label-Ziele', [5740, 220], ['labels'], `
const c = ${S};
const label = $('Angebot-Label wählen').first().json.label;
const r = $input.first().json || {};
const m = (Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.value) && r.body.value[0]) || null;
const ziele = [];
if (m) ziele.push({ id: m.id, categories: labels.kategorien(c, m.categories, [label]) });
// Beantwortet: auch die Kundenantwort bekommt das Label.
if (label === 'angebot_beantwortet') {
	let b = {};
	try { b = $('Bestätigung bauen').first().json || {}; } catch (x) { b = {}; }
	if (b.antwort_id) ziele.push({ id: b.antwort_id, categories: labels.kategorien(c, b.antwort_kategorien, [label]) });
}
// Mindestens ein Item, damit die Schleife weiterläuft (ohne Ziel: Aufruf ins Leere, ohne Wirkung).
return (ziele.length ? ziele : [{ id: '', categories: [] }]).map((json) => ({ json }));
`);
	const labelSetzen = graph(wf, 'Angebot-Label setzen', [5960, 220], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.id || 'keine-mail') }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: { retryOnFail: false } }, VOLL);

	// ---------------------------------------------------------------- Labels im Postfach anlegen (stündlich, falls sie fehlen)
	const labelsLesen = graph(wf, 'Labels lesen', [1120, 560], 'GET', `=${GRAPH}/users/${P}/outlook/masterCategories`, { node: { retryOnFail: false, executeOnce: true } }, VOLL);
	const labelsFehlend = wf.code('Fehlende Labels', [1340, 560], ['labels'], `
const r = $input.first().json || {};
// Nicht lesbar (z. B. fehlendes Recht): nichts anlegen; Labels werden trotzdem gesetzt (dann ohne Farbe).
if (Number(r.statusCode) !== 200 || !r.body || !Array.isArray(r.body.value)) return [];
return labels.fehlende(${S}, r.body.value).map((json) => ({ json }));
`);
	const labelAnlegen = graph(wf, 'Label anlegen', [1560, 560], 'POST', `=${GRAPH}/users/${P}/outlook/masterCategories`,
		{ body: '={{ JSON.stringify({ displayName: $json.displayName, color: $json.color }) }}', node: { retryOnFail: false } },
		// Einzeln mit Pause: parallele Aufrufe scheitern an der Kategorienliste (409) bzw. Drosselung (429).
		{ ...VOLL, batching: { batch: { batchSize: 1, batchInterval: 1500 } } });

	// ---------------------------------------------------------------- Verbindungen
	wf.kette(takt, einstellungen);
	wf.kette(stuendlich, einstellungen);
	wf.kette(einstellungen, config, kunde, aufgabe);
	wf.verbinde(aufgabe, eingang, 0);
	wf.verbinde(aufgabe, loeschen, 1);
	wf.verbinde(aufgabe, labelsLesen, 1);
	wf.kette(labelsLesen, labelsFehlend, labelAnlegen);

	wf.kette(eingang, gesendet, vorgaenge, einordnen, jeMail);
	wf.verbinde(jeMail, merken, 0);
	wf.verbinde(jeMail, welcheMail, 1);
	wf.verbinde(welcheMail, angebotMerken, 0);
	wf.verbinde(welcheMail, auftrag, 1);
	wf.verbinde(welcheMail, jeMail, 2);
	wf.kette(angebotMerken, angebotLabel, angebotMarkieren, jeMail);
	wf.kette(auftrag, ki, kiPruefen, istAnfrage);
	wf.verbinde(istAnfrage, antwortAnlegen, 0);
	wf.verbinde(istAnfrage, mailMarkieren, 1);
	wf.verbinde(istAnfrage, jeMail, 2);
	wf.kette(antwortAnlegen, entwurfBefuellen, anfrageDaten, mailMarkieren, anfrageZeile, anfrageSpeichern, verlaufLesen, verlaufZiele, verlaufSetzen, jeMail);

	wf.kette(loeschen, faellig, aufteilen, jeAngebot);
	wf.verbinde(jeAngebot, vorbereiten, 1);
	wf.kette(vorbereiten, verlauf, kopfzeile, betreffSuche, antworten, entscheiden, antwortWeiche);
	wf.verbinde(antwortWeiche, aenderung, 0);
	wf.verbinde(antwortWeiche, textBauen, 1);
	wf.verbinde(antwortWeiche, bstText, 2);
	wf.verbinde(antwortWeiche, aenderung, 3);
	wf.kette(textBauen, mailSuchen, nfAnlegen, nfBefuellen, nfDaten, aenderung);
	wf.kette(bstText, bstAnlegen, bstBefuellen, bstDaten, aenderung);
	wf.kette(aenderung, aktualisieren, labelWahl, labelNoetig);
	wf.verbinde(labelNoetig, labelSuchen, 0);
	wf.verbinde(labelNoetig, jeAngebot, 1);
	wf.kette(labelSuchen, labelZiele, labelSetzen, jeAngebot);
	return wf;
};

module.exports.NAME = NAME;
module.exports.EINSTELLUNGEN = EINSTELLUNGEN;
