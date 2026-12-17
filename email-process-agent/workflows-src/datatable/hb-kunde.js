'use strict';
// Handwerk-Agent: Kunden-Workflow "HB Kunde" (je Kunde eine identische Kopie, nur mit seinen Credentials).
// Wird vom HB Startpunkt aufgerufen (aktion: mails | nachfassen | zustand | bericht) und bekommt dabei die
// Einstellungen und Regeln des Kunden aus dem Google Sheet (cfg). Es wird nie eine Mail gesendet, nur Entwürfe.
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const GRAPH = 'https://graph.microsoft.com/v1.0';
const OPENAI = 'https://api.openai.com/v1/chat/completions';
const S = "$('Einstellungen').first().json.cfg";
const P = `{{ encodeURIComponent(${S}.postfach) }}`;
const TABELLE = 'hb_vorgaenge';
const PROP_HB = 'String {00020329-0000-0000-C000-000000000046} Name HB-Vorgang-ID';
const VOLL = { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } };
const TEXT_BODY = { 'Prefer': 'outlook.body-content-type="text"' };

const ALLE_KOPIEN = `// ===== Gleich für alle Kopien (nicht je Kunde ändern) =====
const KI = {
	modell: 'gpt-4o-mini',   // OpenAI-Modell für das Auslesen der Anfragen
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

function teams(wf, name, pos) {
	return wf.node(name, 'n8n-nodes-base.httpRequest', pos, {
		method: 'POST',
		url: `=${GRAPH}/teams/{{ encodeURIComponent(${S}.teams_team_id) }}/channels/{{ encodeURIComponent(${S}.teams_kanal_id) }}/messages`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.payload) }}',
		options: { ...VOLL, timeout: 20000 },
	}, { onError: 'continueRegularOutput', alwaysOutputData: true });
}

function weiche(wf, name, pos, wege, fallback) {
	return wf.node(name, 'n8n-nodes-base.switch', pos, {
		mode: 'rules',
		rules: {
			values: wege.map((w) => ({
				conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: fallback ? { fallbackOutput: 'extra', renameFallbackOutput: fallback } : {},
	});
}

module.exports = function () {
	const wf = new Workflow('HB Kunde');
	wf.settings.timezone = 'Europe/Berlin';
	// Ausführungsdaten enthalten Mailinhalte: erfolgreiche Läufe nicht speichern (Fehler schon).
	wf.settings.saveDataSuccessExecution = 'none';

	wf.notiz('Notiz Zweck', [-140, -900], [
		'## HB Kunde (Handwerk-Agent, je Kunde eine Kopie)',
		'**Zweck:** Anfragen & Angebote für Handwerk und Bau. Wird nur vom **HB Startpunkt** aufgerufen; Einstellungen und Regeln (Alle Gewerke + Gewerk + eigene) kommen aus dem Google Sheet „Handwerk-Agent Config“. Es wird **nie** gesendet – nur Entwürfe in Outlook und Meldungen in Teams.',
		'**mails (alle 10 Min.):** Posteingang seit dem letzten Lauf → Anfrage? (KI, ohne Tools; Mailinhalt gilt als nicht vertrauenswürdig) → Angaben auslesen → fehlt eine Pflichtangabe: **Rückfrage-Entwurf** mit den Fragen aus dem Sheet (höchstens 3), sonst **Antwort-Entwurf** → Teams-Karte mit Angaben und Knöpfen zum Entwurf. Antwortet der Kunde auf die Rückfrage, wird die Anfrage neu ausgewertet. Gesendete Elemente → Angebot? (Wörter aus „Angebot erkennen“) → zum Nachfassen merken.',
		'**nachfassen (stündlich):** fällige Angebote → Antwort gekommen (Verlauf, Kopfzeile, Betreff, Empfänger)? → sonst Nachfass-Entwurf mit Nachfass-Satz aus dem Sheet + Teams-Karte. Unzustellbar → Teams-Hinweis. Fristen in Werktagen (Feiertage, Bundesland, freie Tage) oder Kalendertagen. **zustand:** Postfach und Teams erreichbar? (Antwort an den Startpunkt). **bericht:** Wochenbericht in Teams.',
		'**Outlook-Kategorien:** am Ende jedes Laufs bekommen die Mails der geänderten Vorgänge eine farbige Kategorie: Anfrage – Angaben fehlen (orange), Anfrage – vollständig (grün), Angebot offen (blau), Angebot nachgefasst (gelb), Angebot beantwortet (türkis), Angebot unzustellbar (rot). Fremde Kategorien bleiben. Fehler hier stoppen nie den Lauf.',
		'**Einrichten (je Kunde):** 1) Workflow duplizieren, z. B. „HB Kunde mueller-shk“. 2) Outlook-Credential in allen Graph-Nodes, Teams-Credential in den Teams-Nodes, OpenAI-Credential in „KI fragen“. 3) Settings → Error Workflow: „HB Startpunkt“. 4) Workflow-ID ins Sheet (Blatt Kunden) eintragen. Nicht veröffentlichen nötig: der Startpunkt ruft ihn auf. Die Tabelle hb_vorgaenge teilen sich alle Kunden (Spalte kunde_id).',
		'**Logik:** src/hbKunde.js (Einordnen, KI-Auftrag, Entwurf, Karten, Bericht), src/angebote.js + src/ipsVerlauf.js (Antwort-Erkennung, Nachfass-Text), src/ipsAngebot.js + src/fristen.js (Werktage, Feiertage, „gültig bis“).',
	].join('\n'), { breite: 1000, hoehe: 460 });

	// ---------------------------------------------------------------- Aufruf vom Startpunkt
	const start = wf.trigger('Vom Startpunkt', [0, 200], [
		['aktion', 'string'],
		['cfg', 'string'],
		['jetzt', 'string'],
		['seit', 'string'],
	]);
	const einstellungen = wf.code('Einstellungen', [220, 200], ['hbKunde'], `
${ALLE_KOPIEN}

const e = $input.first().json;
const cfg = hbKunde.cfgLesen(e.cfg);
const zeit = (s) => { const d = new Date(s); return s && Number.isFinite(d.getTime()) ? d : null; };
const jetzt = (zeit(e.jetzt) || new Date()).toISOString();
const j = new Date(jetzt).getTime();
let seit = zeit(e.seit) ? zeit(e.seit).getTime() : j - 15 * 60000;
seit = Math.min(j, Math.max(seit, j - 24 * 3600000));
if (!['mails', 'nachfassen', 'zustand', 'bericht'].includes(e.aktion)) throw new Error('Unbekannte aktion "' + String(e.aktion).slice(0, 30) + '"');
return [{ json: { weg: e.aktion, cfg, jetzt, seit: new Date(seit).toISOString(), modell: KI.modell } }];
`);
	const wasTun = weiche(wf, 'Was ist zu tun?', [440, 200], ['mails', 'nachfassen', 'zustand', 'bericht']);

	// ================================================================ mails
	const eingang = graph(wf, 'Posteingang lesen', [680, -400], 'GET', `=${GRAPH}/users/${P}/mailFolders/inbox/messages`, {
		query: {
			$filter: "=receivedDateTime ge {{ $('Einstellungen').first().json.seit }}",
			$select: 'id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,isDraft,body',
			$orderby: 'receivedDateTime asc',
			$top: '200',
		},
		headers: TEXT_BODY,
		node: { executeOnce: true },
	});
	const gesendet = graph(wf, 'Gesendete lesen', [900, -400], 'GET', `=${GRAPH}/users/${P}/mailFolders/sentitems/messages`, {
		query: {
			$filter: "=sentDateTime ge {{ $('Einstellungen').first().json.seit }}",
			$select: 'id,internetMessageId,conversationId,subject,toRecipients,ccRecipients,sentDateTime,isDraft,uniqueBody,hasAttachments',
			$expand: `attachments($select=name),singleValueExtendedProperties($filter=id eq '${PROP_HB}')`,
			$top: '100',
		},
		headers: TEXT_BODY,
		node: { executeOnce: true },
	});
	const vorgaenge = wf.tabelle('Vorgänge lesen', [1120, -400], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const einordnen = wf.code('Mails einordnen', [1340, -400], ['hbKunde', 'angebote', 'fristen', 'ipsAngebot'], `
const e = $('Einstellungen').first().json;
const c = e.cfg;
const crypto = require('crypto');
const r = hbKunde.einordnen({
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
return [...angebotsZeilen, ...r.anfragen.map((a) => ({ json: { typ: 'mail', mail: a.mail, vorher: a.vorher } }))];
`);
	const welcheMail = wf.node('Anfrage oder Angebot?', 'n8n-nodes-base.switch', [1560, -400], {
		mode: 'rules',
		rules: {
			values: [['angebot', 'angebot'], ['mail', 'anfrage']].map(([w, key]) => ({
				conditions: bedingungen([bedingung('={{ $json.typ }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: key,
			})),
		},
		options: {},
	});
	const angebotMerken = wf.tabelle('Angebot merken', [1780, -560], 'insert', TABELLE);

	// ---------------------------------------------------------------- je Anfrage: KI, Entwurf, Teams, speichern
	const jeAnfrage = wf.node('Je Anfrage', 'n8n-nodes-base.splitInBatches', [1780, -300], { batchSize: 1, options: {} });
	const auftrag = wf.code('KI-Auftrag bauen', [2000, -220], ['hbKunde'], `
const e = $('Einstellungen').first().json;
const a = $('Je Anfrage').first().json;
return [{ json: { body: hbKunde.kiAuftrag({ cfg: e.cfg, mail: a.mail, vorher: a.vorher, modell: e.modell }) } }];
`);
	const ki = wf.node('KI fragen', 'n8n-nodes-base.httpRequest', [2220, -220], {
		method: 'POST',
		url: OPENAI,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'openAiApi',
		sendBody: true,
		specifyBody: 'json',
		jsonBody: '={{ JSON.stringify($json.body) }}',
		options: { ...VOLL, timeout: 60000 },
	}, Workflow.retry());
	const kiPruefen = wf.code('KI-Antwort prüfen', [2440, -220], ['hbKunde'], `
const e = $('Einstellungen').first().json;
const a = $('Je Anfrage').first().json;
const k = hbKunde.kiErgebnis($input.first().json, e.cfg);
if (!k.ist_anfrage) return [{ json: { anfrage: false } }];
const d = hbKunde.entwurf({ cfg: e.cfg, ki: k, absender_name: a.mail.from && a.mail.from.emailAddress && a.mail.from.emailAddress.name });
const vorgang_id = a.vorher ? String(a.vorher.vorgang_id) : 'V-' + require('crypto').randomUUID();
return [{ json: { anfrage: true, ki: k, e: d, vorgang_id } }];
`);
	const istAnfrage = wf.node('Anfrage?', 'n8n-nodes-base.if', [2660, -220], {
		conditions: bedingungen([bedingung('={{ $json.anfrage }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const antwortAnlegen = graph(wf, 'Antwort-Entwurf anlegen', [2880, -300], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($('Je Anfrage').first().json.mail.id) }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } }, VOLL);
	const entwurfBefuellen = graph(wf, 'Antwort-Entwurf befüllen', [3100, -300], 'PATCH',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.id) || 'entwurf-fehlt') }}`, {
			body: `={{ JSON.stringify({ body: { contentType: 'HTML', content: $('KI-Antwort prüfen').first().json.e.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_HB)}, value: $('KI-Antwort prüfen').first().json.vorgang_id }] }) }}`,
			node: { retryOnFail: false },
		}, VOLL);
	const anfrageKarte = wf.code('Anfrage-Karte bauen', [3320, -300], ['hbKunde'], `
const e = $('Einstellungen').first().json;
const a = $('Je Anfrage').first().json;
const p = $('KI-Antwort prüfen').first().json;
const angelegt = $('Antwort-Entwurf anlegen').first().json || {};
const befuellt = $input.first().json || {};
const ok = Number(angelegt.statusCode) === 201 && Number(befuellt.statusCode) === 200;
const entwurf_id = ok ? String(angelegt.body.id) : '';
const k = ok
	? hbKunde.anfrageKarte({ cfg: e.cfg, mail: a.mail, ki: p.ki, e: p.e, entwurf_id, erneut: !!a.vorher })
	: hbKunde.anfrageOhneEntwurfKarte({ mail: a.mail, ki: p.ki });
return [{ json: { payload: hbKunde.teamsNachricht(k), entwurf_id } }];
`);
	const anfrageTeams = teams(wf, 'Teams Anfrage senden', [3540, -300]);
	const anfrageDaten = wf.code('Anfrage (Daten)', [3760, -300], ['hbKunde'], `
const e = $('Einstellungen').first().json;
const a = $('Je Anfrage').first().json;
const p = $('KI-Antwort prüfen').first().json;
const z = hbKunde.anfrageZeile({ cfg: e.cfg, mail: a.mail, vorher: a.vorher, e: p.e, entwurf_id: $('Anfrage-Karte bauen').first().json.entwurf_id, jetzt: e.jetzt, vorgang_id: p.vorgang_id });
for (const k of Object.keys(z)) if (z[k] === '' && ['faellig_am', 'erledigt_am', 'loeschen_ab'].includes(k)) delete z[k];
return [{ json: z }];
`);
	const anfrageSpeichern = wf.tabelle('Anfrage speichern', [3980, -300], 'upsert', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['typ', 'eq', 'anfrage'], ['conversation_id', 'eq', "={{ $json.conversation_id || '__kein_verlauf__' }}"]],
	});

	// ================================================================ nachfassen
	const loeschen = wf.tabelle('Alte Vorgänge löschen', [680, 200], 'deleteRows', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['loeschen_ab', 'lt', "={{ $('Einstellungen').first().json.jetzt }}"]],
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });
	const faellig = wf.tabelle('Fällige Angebote lesen', [900, 200], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`], ['typ', 'eq', 'angebot'], ['status', 'eq', 'offen'], ['faellig_am', 'lte', "={{ $('Einstellungen').first().json.jetzt }}"]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const aufteilen = wf.code('Fällige aufteilen', [1120, 200], [], `
// Höchstens 20 je Lauf, der Rest kommt im nächsten Lauf.
return $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined && z.vorgang_id && z.status === 'offen')
	.sort((a, b) => String(a.faellig_am).localeCompare(String(b.faellig_am))).slice(0, 20)
	.map((z) => ({ json: z }));
`);
	const jeAngebot = wf.node('Je Angebot', 'n8n-nodes-base.splitInBatches', [1340, 200], { batchSize: 1, options: {} });
	const vorbereiten = wf.code('Antwortsuche vorbereiten', [1560, 280], ['angebote', 'ipsVerlauf'], `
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
	const verlauf = graph(wf, 'Verlauf lesen', [1780, 280], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter_verlauf }}', $select: 'from,receivedDateTime,sentDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '100' },
		node: lesenOpt,
	}, VOLL);
	const kopfzeile = graph(wf, 'Antworten per Kopfzeile lesen', [2000, 280], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_kopfzeile }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const betreffSuche = graph(wf, 'Betreff-Suche lesen', [2220, 280], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $search: "={{ $('Antwortsuche vorbereiten').first().json.suche_betreff || '\"subject:keinsuchbegriffvorhanden\"' }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview,toRecipients,ccRecipients', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const antworten = graph(wf, 'Empfänger-Antworten lesen', [2440, 280], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "={{ $('Antwortsuche vorbereiten').first().json.filter_absender }}", $select: 'from,receivedDateTime,isDraft,subject,bodyPreview', $top: '50' },
		node: lesenOpt,
	}, VOLL);
	const entscheiden = wf.code('Entscheiden', [2660, 280], ['angebote', 'fristen', 'ipsAngebot', 'ipsVerlauf'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const jetzt = $('Einstellungen').first().json.jetzt;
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
if (r.unzustellbar) return [{ json: { weg: 'unzustellbar', aenderung: { status: angebote.STATUS.BEENDET, grund: 'unzustellbar', ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
if (d.weg !== 'nachfassen') return [{ json: { weg: 'nichts', grund: d.grund } }];
// Ein Mitarbeiter hat schon selbst nachgefasst: Frist ab dieser Mail neu rechnen.
if (r.letzteEigene) {
	const neu = ipsAngebot.faellig(r.letzteEigene, ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage), c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
	if (new Date(neu).getTime() > new Date(jetzt).getTime()) return [{ json: { weg: 'speichern', aenderung: { faellig_am: neu, grund: 'selbst nachgefasst' } } }];
}
return [{ json: { weg: 'nachfassen', nr: Number(z.nachfass_nr || 0) + 1 } }];
`);
	const antwortWeiche = weiche(wf, 'Antwort gekommen?', [2880, 280], ['speichern', 'nachfassen', 'unzustellbar'], 'nichts');

	// ---------------------------------------------------------------- nachfassen: Entwurf, Teams, fortschreiben
	const textBauen = wf.code('Nachfass-Text bauen', [3100, 380], ['angebote', 'entwurf', 'ipsAngebot', 'hbKunde'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const e = angebote.empfaengerLesen(z);
const erster = e.an[0] || e.cc[0] || {};
const gueltig = ipsAngebot.gueltigSatz({ gueltig_bis: z.gueltig_bis, jetzt: $('Einstellungen').first().json.jetzt, sprache: c.sprache, anrede_stil: c.anrede_stil, zone: c.zeitzone });
const zusatz = [gueltig, hbKunde.nachfassZusatz(c)].filter(Boolean).join(' ');
const t = angebote.nachfassText({ config: c, name: erster.name || '', gesendet_am: z.gesendet_am, zone: c.zeitzone, referenz: '', nr: $('Entscheiden').first().json.nr, entwurf, zusatz });
const liste = (x) => x.map((r) => String(r.adresse || '').trim().toLowerCase()).filter((a) => /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$/i.test(a)).slice(0, 20).map((a) => ({ emailAddress: { address: a } }));
const an = liste(e.an);
const cc = liste(e.cc);
return [{ json: { html: t.html, an: an.length ? an : cc, cc: an.length ? cc : [], filter: "internetMessageId eq '" + String(z.message_id).replace(/'/g, "''") + "'" } }];
`);
	const mailSuchen = graph(wf, 'Angebot-Mail suchen', [3320, 380], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: '={{ $json.filter }}', $select: 'id,subject', $top: '2' },
		node: { retryOnFail: false },
	}, VOLL);
	const nfAnlegen = graph(wf, 'Nachfass-Entwurf anlegen', [3540, 380], 'POST',
		`=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.value && $json.body.value[0] && $json.body.value[0].id) || 'angebot-nicht-gefunden') }}/createReply`,
		{ body: '={}', node: { retryOnFail: false } }, VOLL);
	const nfBefuellen = graph(wf, 'Nachfass-Entwurf befüllen', [3760, 380], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent(($json.body && $json.body.id) || 'entwurf-fehlt') }}`, {
		body: `={{ JSON.stringify({ toRecipients: $('Nachfass-Text bauen').first().json.an, ccRecipients: $('Nachfass-Text bauen').first().json.cc, body: { contentType: 'HTML', content: $('Nachfass-Text bauen').first().json.html }, singleValueExtendedProperties: [{ id: ${JSON.stringify(PROP_HB)}, value: $('Je Angebot').first().json.vorgang_id }] }) }}`,
		node: { retryOnFail: false },
	}, VOLL);
	const nfKarte = wf.code('Nachfass-Karte bauen', [3980, 380], ['angebote', 'ipsAngebot', 'hbKunde'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const jetzt = $('Einstellungen').first().json.jetzt;
const angelegt = $('Nachfass-Entwurf anlegen').first().json || {};
const ok = Number(angelegt.statusCode) === 201 && Number(($input.first().json || {}).statusCode) === 200;
const entwurf_id = ok ? String(angelegt.body.id) : '';
const k = angebote.followUpKarte({ zeile: z, zone: c.zeitzone, jetzt, entwurf_id });
const extra = ipsAngebot.kartenZeilen({ betrag: z.betrag, gueltig_bis: z.gueltig_bis, jetzt, zone: c.zeitzone });
k.karte.body.splice(3, 0, ...extra.map((t) => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Small' })));
if (!ok) {
	k.karte.body[0] = { ...k.karte.body[0], text: 'Angebot unbeantwortet - bitte selbst nachfassen', color: 'warning' };
	k.karte.body.push({ type: 'TextBlock', text: '⚠️ Der Nachfass-Entwurf konnte nicht angelegt werden (Angebots-Mail nicht gefunden?).', wrap: true });
}
return [{ json: { payload: hbKunde.teamsNachricht(k.karte), entwurf_id } }];
`);
	const nfTeams = teams(wf, 'Teams Nachfassen senden', [4200, 380]);
	const nfDaten = wf.code('Nachfassen (Daten)', [4420, 380], ['angebote', 'fristen', 'ipsAngebot'], `
const c = ${S};
const z = $('Je Angebot').first().json;
const jetzt = $('Einstellungen').first().json.jetzt;
const tage = ipsAngebot.tageFuer(c, z.betrag, c.angebote.tage);
const n = angebote.nachNachfassen({ zeile: z, angebote: { ...c.angebote, tage }, cfg: c, jetzt, entwurf_id: $('Nachfass-Karte bauen').first().json.entwurf_id, aufbewahrung_tage: c.aufbewahrung_tage });
if (n.faellig_am) n.faellig_am = ipsAngebot.faellig(jetzt, tage, c, { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage });
const teamsOk = Number(($input.first().json || {}).statusCode) === 201;
return [{ json: { ...n, grund: teamsOk ? 'nachgefasst' : 'teams fehlgeschlagen' } }];
`);
	const unzKarte = wf.code('Unzustellbar-Karte bauen', [3100, 560], ['angebote', 'hbKunde'], `
const c = ${S};
return [{ json: { payload: hbKunde.teamsNachricht(angebote.unzustellbarKarte({ zeile: $('Je Angebot').first().json, zone: c.zeitzone })) } }];
`);
	const unzTeams = teams(wf, 'Teams unzustellbar senden', [3320, 560]);
	const aenderung = wf.code('Änderung (Daten)', [4640, 200], [], `
// Änderung aus dem Zweig, der gelaufen ist (beantwortet / selbst nachgefasst / unzustellbar / nachgefasst).
// (In der Schleife zählt die Entscheidung dieser Runde, nicht ob der Nachfass-Zweig irgendwann schon lief.)
const d = $('Entscheiden').first().json;
if (d.weg === 'nachfassen') return [{ json: $('Nachfassen (Daten)').first().json }];
return [{ json: d.aenderung }];
`);
	const aktualisieren = wf.tabelle('Vorgang aktualisieren', [4860, 200], 'update', TABELLE, {
		bedingungen: [['id', 'eq', "={{ $('Je Angebot').first().json.id }}"], ['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
	});

	// ================================================================ Outlook-Kategorien (am Ende von mails und nachfassen; stört nie)
	// Setzt an allen Mails eines Verlaufs die Kategorie passend zum Stand (z. B. "Anfrage – Angaben fehlen", "Angebot offen").
	const katLesen = wf.tabelle('Vorgänge für Kategorien lesen', [5100, -100], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });
	const katPlanen = wf.code('Kategorien planen', [5320, -100], ['hbKunde'], `
// Nur Verläufe, deren Vorgang in diesem Lauf angelegt oder geändert wurde.
const e = $('Einstellungen').first().json;
const zeilen = $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined);
return hbKunde.kategorienPlan({ zeilen, seit: e.jetzt, kunde_id: e.cfg.kunde_id }).map((p) => ({ json: p }));
`);
	const katOpt = { retryOnFail: false, onError: 'continueRegularOutput' };
	// Legt die Kategorie (mit Farbe) in der Kategorienliste des Postfachs an; gibt es sie schon, kommt ein Fehler, der ignoriert wird.
	const katAnlegen = graph(wf, 'Kategorie anlegen', [5540, -100], 'POST', `=${GRAPH}/users/${P}/outlook/masterCategories`,
		{ body: "={{ JSON.stringify({ displayName: $json.name || 'ohne', color: $json.farbe || 'preset7' }) }}", node: katOpt }, VOLL);
	const katMails = graph(wf, 'Mails für Kategorie lesen', [5760, -100], 'GET', `=${GRAPH}/users/${P}/messages`, {
		query: { $filter: "=conversationId eq '{{ String($('Kategorien planen').item.json.conversation_id).replace(/'/g, \"''\") }}'", $select: 'id,categories,isDraft', $top: '50' },
		node: katOpt,
	}, VOLL);
	const katBerechnen = wf.code('Kategorien berechnen', [5980, -100], ['hbKunde'], `
// Eigene Kategorien ersetzen bzw. entfernen, fremde bleiben; nur Mails, die sich ändern.
const plan = $('Kategorien planen').all();
const out = [];
$input.all().forEach((it, i) => {
	const p = plan[i] && plan[i].json;
	const r = it.json || {};
	if (!p || Number(r.statusCode) !== 200 || !r.body || !Array.isArray(r.body.value)) return;
	for (const m of r.body.value) {
		const neu = hbKunde.neueKategorien(m, p.name);
		if (neu) out.push({ json: { graph_id: m.id, categories: neu } });
	}
});
return out.slice(0, 200);
`);
	const katSetzen = graph(wf, 'Kategorie setzen', [6200, -100], 'PATCH', `=${GRAPH}/users/${P}/messages/{{ encodeURIComponent($json.graph_id) }}`,
		{ body: '={{ JSON.stringify({ categories: $json.categories }) }}', node: katOpt }, VOLL);

	// ================================================================ zustand (Antwort an den Startpunkt)
	const postfachPruefen = graph(wf, 'Postfach prüfen', [680, 760], 'GET', `=${GRAPH}/users/${P}/mailFolders/inbox`,
		{ query: { $select: 'id' }, node: { retryOnFail: false, executeOnce: true, alwaysOutputData: true } }, VOLL);
	const teamsPruefen = wf.node('Teams prüfen', 'n8n-nodes-base.httpRequest', [900, 760], {
		method: 'GET',
		url: `=${GRAPH}/teams/{{ encodeURIComponent(${S}.teams_team_id) }}/channels/{{ encodeURIComponent(${S}.teams_kanal_id) }}`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'microsoftTeamsOAuth2Api',
		sendQuery: true,
		specifyQuery: 'keypair',
		queryParameters: { parameters: [{ name: '$select', value: 'id' }] },
		options: { ...VOLL, timeout: 20000 },
	}, { executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput' });
	const zustand = wf.code('Zustand zurückgeben', [1120, 760], [], `
// Letzter Node dieses Zweigs: seine Ausgabe geht an den Startpunkt (Telegram bei Problemen, entprellt).
const s = (r) => { const n = Number(r && r.statusCode); return Number.isFinite(n) ? n : 0; };
return [{ json: { postfach_status: s($('Postfach prüfen').first().json), teams_status: s($input.first().json) } }];
`);

	// ================================================================ bericht
	const alleLesen = wf.tabelle('Alle Vorgänge lesen', [680, 960], 'get', TABELLE, {
		bedingungen: [['kunde_id', 'eq', `={{ ${S}.kunde_id }}`]],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const berichtBauen = wf.code('Wochenbericht bauen', [900, 960], ['hbKunde'], `
const e = $('Einstellungen').first().json;
const zeilen = $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const w = hbKunde.wochenbericht({ zeilen, jetzt: e.jetzt, cfg: e.cfg });
return [{ json: { payload: hbKunde.teamsNachricht(w.karte), zahlen: w.zahlen } }];
`);
	const berichtTeams = teams(wf, 'Teams Wochenbericht senden', [1120, 960]);

	// ---------------------------------------------------------------- Verbindungen
	wf.kette(start, einstellungen, wasTun);
	wf.verbinde(wasTun, eingang, 0);
	wf.verbinde(wasTun, loeschen, 1);
	wf.verbinde(wasTun, postfachPruefen, 2);
	wf.verbinde(wasTun, alleLesen, 3);
	wf.kette(eingang, gesendet, vorgaenge, einordnen, welcheMail);
	wf.verbinde(welcheMail, angebotMerken, 0);
	wf.verbinde(welcheMail, jeAnfrage, 1);
	wf.verbinde(jeAnfrage, auftrag, 1);
	wf.kette(auftrag, ki, kiPruefen, istAnfrage);
	wf.verbinde(istAnfrage, antwortAnlegen, 0);
	wf.verbinde(istAnfrage, jeAnfrage, 1);
	wf.kette(antwortAnlegen, entwurfBefuellen, anfrageKarte, anfrageTeams, anfrageDaten, anfrageSpeichern, jeAnfrage);

	wf.kette(loeschen, faellig, aufteilen, jeAngebot);
	wf.verbinde(jeAngebot, vorbereiten, 1);
	wf.kette(vorbereiten, verlauf, kopfzeile, betreffSuche, antworten, entscheiden, antwortWeiche);
	wf.verbinde(antwortWeiche, aenderung, 0);
	wf.verbinde(antwortWeiche, textBauen, 1);
	wf.verbinde(antwortWeiche, unzKarte, 2);
	wf.verbinde(antwortWeiche, jeAngebot, 3);
	wf.kette(textBauen, mailSuchen, nfAnlegen, nfBefuellen, nfKarte, nfTeams, nfDaten, aenderung);
	wf.kette(unzKarte, unzTeams, aenderung);
	wf.kette(aenderung, aktualisieren, jeAngebot);

	wf.verbinde(angebotMerken, katLesen, 0);
	wf.verbinde(jeAnfrage, katLesen, 0);
	wf.verbinde(jeAngebot, katLesen, 0);
	wf.kette(katLesen, katPlanen, katAnlegen, katMails, katBerechnen, katSetzen);

	wf.kette(postfachPruefen, teamsPruefen, zustand);
	wf.kette(alleLesen, berichtBauen, berichtTeams);
	return wf;
};
