'use strict';
// Handwerk-Agent: gemeinsamer Fehler-Workflow aller Kunden-Kopien. Telegram NUR für Workflow-Fehler.
// Erste Zeile der Meldung = Firmenname des Kunden (aus dem Sheet), danach Schritt, Fehler, Zeit, Ausführung.
const { Workflow } = require('../tools/lib/n8n');

const NAME = 'Handwerk-Agent – Fehleralarm';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

const EINSTELLUNGEN = `// ===== Einmal ausfüllen =====
const ALARM = {
	sheet_id: '<sheet-id>',            // ID des Google Sheets "Handwerk-Agent Config" (für den Firmennamen)
	telegram_chat_id: '<chat-id>',     // Telegram-Chat des Betreibers für alle Fehlermeldungen
	zeitzone: 'Europe/Berlin',
};
// ===== Ende =====`;

module.exports = function () {
	const wf = new Workflow(NAME);
	wf.settings.timezone = 'Europe/Berlin';

	wf.notiz('Notiz Zweck', [-140, -420], [
		'## Handwerk-Agent – Fehleralarm (einmal für alle Kunden)',
		'**Zweck:** Bricht ein Lauf einer Kunden-Kopie ab, kommt hier eine Telegram-Nachricht an. Telegram ist **nur** für Workflow-Fehler.',
		'**Meldung:** 1. Zeile Firmenname (aus dem Sheet; erkannt über die Workflow-ID im Sheet oder den Namen „Handwerk-Agent – <kunde_id>“), dann Schritt, Fehler, Zeit und Ausführung. E-Mail-Adressen werden unkenntlich gemacht. Gleiche Meldungen kommen höchstens alle 6 Stunden.',
		'**Einrichten:** 1) Im Node „Einstellungen“ sheet_id und telegram_chat_id eintragen. 2) Google-Sheets-Credential in „Config lesen“, Telegram-Credential in „Telegram senden“. 3) In jeder Kunden-Kopie: Settings → Error Workflow → dieser Workflow. (Muss nicht veröffentlicht sein.)',
		'**Logik:** src/alarm.js, src/config.js (Repo handwerk-agent/).',
	].join('\n'), { breite: 860, hoehe: 340 });

	const fehler = wf.node('Bei Fehler', 'n8n-nodes-base.errorTrigger', [0, 0], {});
	const einstellungen = wf.code('Einstellungen', [220, 0], [], `
${EINSTELLUNGEN}

const f = [];
if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(ALARM.sheet_id))) f.push('sheet_id');
if (!/^-?\\d{5,20}$/.test(String(ALARM.telegram_chat_id))) f.push('telegram_chat_id');
if (f.length) throw new Error('Node "Einstellungen" unvollständig: ' + f.join(', '));
return [{ json: { sheet_id: ALARM.sheet_id, chat_id: String(ALARM.telegram_chat_id), zone: ALARM.zeitzone, jetzt: new Date().toISOString() } }];
`);
	// Sheet nicht lesbar darf den Alarm nie verhindern: dann nur mit dem Workflow-Namen melden.
	const config = wf.node('Config lesen', 'n8n-nodes-base.httpRequest', [440, 0], {
		method: 'GET',
		url: `=${SHEETS}/{{ encodeURIComponent($json.sheet_id) }}/values:batchGet?ranges=Regeln!A1:B3000&ranges=Kunden!A1:B3000&valueRenderOption=FORMATTED_VALUE`,
		authentication: 'predefinedCredentialType',
		nodeCredentialType: 'googleSheetsOAuth2Api',
		options: { response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } }, timeout: 20000 },
	}, { alwaysOutputData: true, onError: 'continueRegularOutput' });
	const bauen = wf.code('Meldung bauen', [660, 0], ['config', 'alarm'], `
const e = $('Einstellungen').first().json;
const r = $input.first().json || {};
const ok = Number(r.statusCode) === 200 && r.body && Array.isArray(r.body.valueRanges);
let kunden = [];
if (ok) { try { kunden = config.laden((r.body.valueRanges[0] || {}).values || [], (r.body.valueRanges[1] || {}).values || []).kunden; } catch (x) { kunden = []; } }
const m = alarm.meldung({ fehler: $('Bei Fehler').first().json, kunden, sheet_ok: ok, chat_id: e.chat_id, jetzt: e.jetzt, speicher: $getWorkflowStaticData('global'), zone: e.zone });
// Entprellt: keine Nachricht.
return m ? [{ json: m }] : [];
`);
	const telegram = wf.node('Telegram senden', 'n8n-nodes-base.telegram', [880, 0], {
		resource: 'message',
		operation: 'sendMessage',
		chatId: '={{ $json.chat_id }}',
		text: '={{ $json.text }}',
		additionalFields: { appendAttribution: false, disable_web_page_preview: true },
	}, Workflow.retry());

	wf.kette(fehler, einstellungen, config, bauen, telegram);
	return wf;
};

module.exports.NAME = NAME;
