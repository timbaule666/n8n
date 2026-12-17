'use strict';
// Handwerk-Agent: Startpunkt (einmal für alle Kunden). Liest das Config-Sheet, erkennt die Kunden und ruft je Kunde
// dessen Workflow auf. Telegram nur hier und nur bei technischen Fehlern.
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

const STARTPUNKT = `// ===== Startpunkt-Einstellungen: einmal ausfüllen =====
const STARTPUNKT = {
	sheet_id: '<sheet-id>',                   // ID des Google Sheets "Handwerk-Agent Config" (aus der URL …/d/<ID>/edit)
	betreiber_telegram_chat_id: '<chat-id>',  // Telegram-Chat für Meldungen, die keinem Kunden zuzuordnen sind
	zeitzone: 'Europe/Berlin',
};
// ===== Ende Startpunkt-Einstellungen =====`;

module.exports = function () {
	const wf = new Workflow('HB Startpunkt');
	wf.settings.timezone = 'Europe/Berlin';
	// Läuft alle 10 Minuten: erfolgreiche Läufe nicht speichern (Fehler schon).
	wf.settings.saveDataSuccessExecution = 'none';

	wf.notiz('Notiz Zweck', [-140, -620], [
		'## HB Startpunkt (Handwerk-Agent, einmal für alle Kunden)',
		'**Zweck:** Liest das Google Sheet „Handwerk-Agent Config“ (Blätter **Regeln** und **Kunden**, alles untereinander), erkennt die aktiven Kunden und ruft je Kunde dessen Workflow mit seinen Einstellungen und Regeln (Alle Gewerke + sein Gewerk + eigene) auf.',
		'**Anlässe:** alle 10 Minuten → aktion „mails“ (neue Mails seit dem letzten Lauf; der Startpunkt merkt sich je Kunde den Zeitpunkt). Stündlich 6–19 Uhr → „nachfassen“ und „zustand“. Montag 8 Uhr → „bericht“ (wenn Wochenbericht = ja). Error Trigger → ein Kunden-Workflow ist abgebrochen.',
		'**Telegram (nur technische Fehler):** Sheet nicht lesbar, Fehler im Sheet (mit Zeilennummer), Kunde unvollständig (läuft dann nicht), Kunden-Workflow abgebrochen, Postfach/Teams nicht erreichbar. Erste Zeile = Firmenname. Gleiche Meldungen werden entprellt.',
		'**Einrichten:** 1) Im Node „Einstellungen“ sheet_id und betreiber_telegram_chat_id eintragen. 2) Google-Sheets-Credential in „Config lesen“, Telegram-Credential in beiden Telegram-Nodes. 3) Veröffentlichen. 4) In jedem Kunden-Workflow als Error Workflow „HB Startpunkt“ wählen.',
		'**Logik:** src/hbConfig.js (Sheet lesen und prüfen), src/hbStart.js (Planung, Meldungen, Zeitpunkte).',
	].join('\n'), { breite: 900, hoehe: 420 });

	// ---------------------------------------------------------------- Auslöser
	const takt = wf.node('Alle 10 Minuten', 'n8n-nodes-base.scheduleTrigger', [0, -200], {
		rule: { interval: [{ field: 'minutes', minutesInterval: 10 }] },
	});
	const stuendlich = wf.node('Stündlich', 'n8n-nodes-base.scheduleTrigger', [0, 0], {
		rule: { interval: [{ field: 'cronExpression', expression: '15 6-19 * * *' }] },
	});
	const wochen = wf.node('Wochenbericht', 'n8n-nodes-base.scheduleTrigger', [0, 200], {
		rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1' }] },
	});
	const beiFehler = wf.node('Bei Fehler', 'n8n-nodes-base.errorTrigger', [0, 400], {});

	const einstellungen = wf.code('Einstellungen', [240, 100], ['hbStart'], `
${STARTPUNKT}

const S = STARTPUNKT;
const fehler = [];
if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(S.sheet_id))) fehler.push('sheet_id');
if (!/^-?\\d{5,20}$/.test(String(S.betreiber_telegram_chat_id))) fehler.push('betreiber_telegram_chat_id');
if (!/^[A-Za-z_]+\\/[A-Za-z_]+$/.test(String(S.zeitzone))) fehler.push('zeitzone');
if (fehler.length) throw new Error('Startpunkt-Einstellungen unvollständig: ' + fehler.join(', '));
const lief = (n) => { try { return $(n).isExecuted; } catch (x) { return false; } };
const anlass = hbStart.anlass(lief);
return [{ json: { anlass, sheet_id: S.sheet_id, betreiber_chat: String(S.betreiber_telegram_chat_id), zone: S.zeitzone, jetzt: new Date().toISOString(), fehler: anlass === 'fehler' ? $('Bei Fehler').first().json : null } }];
`);

	const lesen = wf.node('Config lesen', 'n8n-nodes-base.httpRequest', [460, 100], {
		method: 'GET',
		url: `=${SHEETS}/{{ encodeURIComponent($json.sheet_id) }}/values:batchGet?ranges=Regeln!A1:B3000&ranges=Kunden!A1:B3000&valueRenderOption=FORMATTED_VALUE`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'googleSheetsOAuth2Api',
		options: { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } }, timeout: 20000 },
	}, { ...Workflow.retry(), alwaysOutputData: true });

	const planen = wf.code('Planen', [680, 100], ['hbConfig', 'hbStart'], `
const e = $('Einstellungen').first().json;
const r = $input.first().json || {};
const ok = Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.valueRanges);
const config = ok ? hbConfig.laden((r.body.valueRanges[0] || {}).values || [], (r.body.valueRanges[1] || {}).values || []) : null;
const p = hbStart.planen({ anlass: e.anlass, config, sheet_status: r.statusCode, jetzt: e.jetzt, speicher: $getWorkflowStaticData('global'), betreiber_chat: e.betreiber_chat, zone: e.zone, fehler: e.fehler });
return [...p.meldungen.map((m) => ({ json: { weg: 'telegram', ...m } })), ...p.aufrufe.map((a) => ({ json: { weg: 'aufruf', ...a } }))];
`);

	const weiche = wf.node('Aufruf oder Meldung?', 'n8n-nodes-base.switch', [900, 100], {
		mode: 'rules',
		rules: {
			values: ['aufruf', 'telegram'].map((w) => ({
				conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: {},
	});

	// ---------------------------------------------------------------- je Kunde nacheinander aufrufen
	const jeKunde = wf.node('Je Kunde', 'n8n-nodes-base.splitInBatches', [1120, 0], { batchSize: 1, options: {} });
	const aufruf = wf.aufrufDynamisch('Kunden-Workflow aufrufen', [1340, 0], '={{ $json.workflow_id }}', [
		['aktion', 'string', '={{ $json.aktion }}'],
		['cfg', 'string', '={{ $json.cfg_text }}'],
		['jetzt', 'string', '={{ $json.jetzt }}'],
		['seit', 'string', '={{ $json.seit }}'],
	], { onError: 'continueErrorOutput', alwaysOutputData: true });
	const nach = wf.code('Nach Aufruf', [1560, -80], ['hbStart'], `
const a = $('Je Kunde').first().json;
const m = hbStart.nachAufruf({ aufruf: a, ergebnis: $input.first().json || {}, jetzt: new Date().toISOString(), speicher: $getWorkflowStaticData('global'), zone: $('Einstellungen').first().json.zone });
return [{ json: m ? { weg: 'telegram', ...m } : { weg: 'weiter' } }];
`);
	const fehlgeschlagen = wf.code('Aufruf fehlgeschlagen', [1560, 100], ['hbStart'], `
const a = $('Je Kunde').first().json;
const f = $input.first().json || {};
const m = hbStart.aufrufFehler({ aufruf: a, fehler: typeof f.error === 'string' ? { message: f.error } : (f.error || f), jetzt: new Date().toISOString(), speicher: $getWorkflowStaticData('global'), zone: $('Einstellungen').first().json.zone });
return [{ json: m ? { weg: 'telegram', ...m } : { weg: 'weiter' } }];
`);
	const melden = wf.node('Melden?', 'n8n-nodes-base.if', [1780, 0], {
		conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, 'telegram')]),
		options: {},
	});
	const telegramKunde = wf.node('Telegram (Kunde)', 'n8n-nodes-base.telegram', [2000, -80], {
		resource: 'message',
		operation: 'sendMessage',
		chatId: '={{ $json.chat_id }}',
		text: '={{ $json.text }}',
		additionalFields: { appendAttribution: false, disable_web_page_preview: true },
	}, { onError: 'continueRegularOutput' });

	const telegram = wf.node('Telegram senden', 'n8n-nodes-base.telegram', [1120, 240], {
		resource: 'message',
		operation: 'sendMessage',
		chatId: '={{ $json.chat_id }}',
		text: '={{ $json.text }}',
		additionalFields: { appendAttribution: false, disable_web_page_preview: true },
	}, { onError: 'continueRegularOutput' });

	// ---------------------------------------------------------------- Verbindungen
	for (const t of [takt, stuendlich, wochen, beiFehler]) wf.kette(t, einstellungen);
	wf.kette(einstellungen, lesen, planen, weiche);
	wf.verbinde(weiche, jeKunde, 0);
	wf.verbinde(weiche, telegram, 1);
	wf.verbinde(jeKunde, aufruf, 1);
	wf.verbinde(aufruf, nach, 0);
	wf.verbinde(aufruf, fehlgeschlagen, 1);
	wf.kette(nach, melden);
	wf.kette(fehlgeschlagen, melden);
	wf.verbinde(melden, telegramKunde, 0);
	wf.verbinde(melden, jeKunde, 1);
	wf.kette(telegramKunde, jeKunde);
	return wf;
};
