'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const C = "$('Config laden').first().json.config";
const Z = "$('Angebot lesen').first().json";
const ENT = "$('Entscheiden').first().json";

module.exports = function () {
	const wf = new Workflow('EPA SW Angebot nachfassen');

	wf.notiz('Notiz Zweck', [-80, -460], [
		'## EPA SW Angebot nachfassen',
		'**Zweck:** Bearbeitet ein gemerktes Angebot (epa_angebote, Status offen), dessen Nachfass-Termin erreicht ist. Eigener Ablauf, unabhängig von den Vorgängen und vom normalen Nachfassen (EPA-04).',
		'**Trigger:** Aufruf durch EPA-18 je fälligem Angebot (Eingaben angebot_id, jetzt).',
		'**Ablauf:** Config lesen → über die Postfach-Kopie prüfen, ob nach dem Angebot eine Antwort kam (im Mailverlauf oder direkt von einem Empfänger, Aktion verlauf_pruefen) → wenn ja: „beantwortet“, kein Nachfassen → sonst: Nachfass-Text (feste Vorlage, src/angebote.js) als Antwort-Entwurf an die Empfänger des Angebots anlegen (Aktion angebot_entwurf), Meldung in „2 Rückfragen“ (Anlass angebot_nachfassen), Zeile fortschreiben (nachfass_nr; nach der letzten Runde „nachgefasst“).',
		'**Nie automatisch senden:** Der Mitarbeiter prüft den Entwurf in Outlook und sendet selbst. Der Entwurf trägt die Freigabe-Kennung (angebot_id), damit EPA-17 ihn nach dem Senden nicht als neues Angebot zählt.',
		'**Fehler:** Kann die Antwort nicht geprüft werden, wird nichts angelegt; der nächste Lauf versucht es erneut.',
	].join('\n'), { breite: 840, hoehe: 360 });

	const trigger = wf.trigger('Bei Aufruf', [0, 0], [
		['angebot_id', 'string'],
		['jetzt', 'string'],
	]);
	const lesen = wf.tabelle('Angebot lesen', [220, 0], 'get', 'epa_angebote', {
		bedingungen: [['angebot_id', 'eq', "={{ $json.angebot_id || '__kein_angebot__' }}"]],
	}, { alwaysOutputData: true });
	const config = wf.aufruf('Config laden', [440, 0], 'EPA SW Config laden', [
		['kunde_id', 'string', "={{ $json.kunde_id || '__kein_kunde__' }}"],
		['postfach', 'string', ''],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const vorplanen = wf.code('Vorplanen', [660, 0], ['angebote'], `
const z = ${Z};
const c = ($('Config laden').first().json || {}).config || null;
const offen = z && z.id !== undefined && z.status === 'offen';
const bereit = offen && c && c.angebote && c.postfach_workflow_id;
const e = offen ? angebote.empfaengerLesen(z) : { an: [], cc: [] };
const daten = offen ? JSON.stringify({ conversation_id: z.conversation_id, absender: [...e.an, ...e.cc].map((r) => r.adresse), seit: z.gesendet_am }) : '';
return [{ json: { verlauf: Boolean(bereit), postfach: c ? c.postfach : '', postfach_workflow_id: c ? c.postfach_workflow_id : '', daten } }];
`);
	const verlaufFrage = wf.node('Antwort prüfen?', 'n8n-nodes-base.if', [880, 0], {
		conditions: bedingungen([bedingung('={{ $json.verlauf }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const verlauf = wf.aufrufDynamisch('Verlauf prüfen', [1100, -100], '={{ $json.postfach_workflow_id }}', [
		['aktion', 'string', 'verlauf_pruefen'],
		['postfach', 'string', '={{ $json.postfach }}'],
		['graph_id', 'string', ''],
		['vorgangs_id', 'string', ''],
		['daten', 'string', '={{ $json.daten }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const entscheiden = wf.code('Entscheiden', [1320, 0], ['angebote'], `
const z = ${Z};
const e = $('Bei Aufruf').first().json;
const jetzt = e.jetzt && Number.isFinite(new Date(e.jetzt).getTime()) ? new Date(e.jetzt).toISOString() : new Date().toISOString();
const c = ($('Config laden').first().json || {}).config || null;
const zeile = z && z.id !== undefined ? z : null;
if (!zeile) return [{ json: { weg: 'warten', grund: 'nicht_gefunden', jetzt } }];
// Config nicht ladbar (z. B. kurz nicht erreichbar): nichts beenden, nächster Lauf versucht es erneut.
if (!c) return [{ json: { weg: 'warten', grund: 'config_fehlt', jetzt } }];
let beantwortet = false;
if ($('Verlauf prüfen').isExecuted) {
	const r = $('Verlauf prüfen').first().json || {};
	// Antwort nicht prüfbar: lieber nichts tun als ungeprüft nachfassen (nächster Lauf versucht es erneut).
	if (r.ok !== true) return [{ json: { weg: 'warten', grund: 'verlauf_nicht_lesbar', jetzt } }];
	beantwortet = angebote.antwortErhalten(r.nachrichten, c.postfach, zeile.gesendet_am);
} else if (c.angebote && zeile.status === 'offen') {
	// Ohne Postfach-Kopie keine Prüfung und kein Entwurf möglich: nicht ungeprüft nachfassen.
	return [{ json: { weg: 'warten', grund: 'verlauf_nicht_geprueft', jetzt } }];
}
const d = angebote.entscheiden({ zeile, angebote: c.angebote, jetzt, beantwortet });
if (d.weg === 'beantwortet' || d.weg === 'beenden') {
	if (zeile.status !== 'offen') return [{ json: { weg: 'warten', grund: d.grund, jetzt } }];
	return [{ json: { weg: 'abschliessen', grund: d.grund, jetzt, aenderung: { status: d.weg === 'beantwortet' ? angebote.STATUS.BEANTWORTET : angebote.STATUS.BEENDET, grund: d.grund, ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
}
if (d.weg !== 'nachfassen') return [{ json: { weg: 'warten', grund: d.grund, jetzt } }];
const nr = Number(zeile.nachfass_nr || 0) + 1;
return [{ json: { weg: 'nachfassen', grund: d.grund, jetzt, nr } }];
`);
	const weiche = wf.node('Weiter', 'n8n-nodes-base.switch', [1540, 0], {
		mode: 'rules',
		rules: {
			values: ['abschliessen', 'nachfassen'].map((w) => ({
				conditions: bedingungen([bedingung('={{ $json.weg }}', { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: { fallbackOutput: 'extra', renameFallbackOutput: 'warten' },
	});

	// ---------------------------------------------------------------- beantwortet / beendet
	const abschlussDaten = wf.code('Abschluss (Daten)', [1760, -200], [], `
return [{ json: ${ENT}.aenderung }];
`);
	const abschluss = wf.tabelle('Angebot abschließen', [1980, -200], 'update', 'epa_angebote', {
		bedingungen: [['id', 'eq', `={{ ${Z}.id }}`], ['status', 'eq', 'offen']],
	}, { alwaysOutputData: true });
	const abschlussAudit = wf.aufruf('Audit: abgeschlossen', [2200, -200], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${Z}.kunde_id }}`],
		['vorgangs_id', 'string', ''],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', `={{ ${ENT}.aenderung.status === 'beantwortet' ? 'Angebot beantwortet – kein Nachfassen' : 'Angebot: Nachfassen beendet' }}`],
		['ausloeser', 'string', 'Cronjob'],
		['details', 'object', `={{ { angebot_id: ${Z}.angebot_id, grund: ${ENT}.grund } }}`],
		['referenz', 'string', `={{ ${Z}.angebot_id }}`],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });

	// ---------------------------------------------------------------- nachfassen
	const bauen = wf.code('Nachfass-Text bauen', [1760, 100], ['angebote', 'entwurf'], `
const c = ${C};
const z = ${Z};
const e = angebote.empfaengerLesen(z);
const erster = e.an[0] || e.cc[0] || {};
const t = angebote.nachfassText({ config: c, name: erster.name || '', gesendet_am: z.gesendet_am, zone: c.zeitzone, referenz: '', nr: ${ENT}.nr, entwurf });
// Antwort auf das gesendete Angebot: der Entwurf liegt im Mailverlauf und ist an die Empfänger des Angebots adressiert.
return [{ json: { html: t.html, message_id: z.angebot_message_id, empfaenger: JSON.stringify({ an: e.an.map((r) => r.adresse), cc: e.cc.map((r) => r.adresse) }) } }];
`);
	const anlegen = wf.aufrufDynamisch('Nachfass-Entwurf anlegen', [1980, 100], `={{ ${C}.postfach_workflow_id }}`, [
		['aktion', 'string', 'angebot_entwurf'],
		['postfach', 'string', `={{ ${C}.postfach }}`],
		['graph_id', 'string', ''],
		['internet_message_id', 'string', '={{ $json.message_id }}'],
		['entwurf_id', 'string', ''],
		['freigabe_id', 'string', `={{ ${Z}.angebot_id }}`],
		['vorgangs_id', 'string', ''],
		['html', 'string', '={{ $json.html }}'],
		['daten', 'string', '={{ $json.empfaenger }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const karte = wf.code('Meldung bauen', [2200, 100], ['angebote'], `
const c = ${C};
const z = ${Z};
const r = $input.first().json || {};
const ok = Boolean(r.entwurf_id);
const html = angebote.karteHtml({ zeile: z, zone: c.zeitzone, tage: c.angebote.tage, nr: ${ENT}.nr, anzahl: c.angebote.anzahl, entwurf_link: r.web_link, entwurf_ok: ok });
return [{ json: { html, entwurf_id: ok ? r.entwurf_id : '', ok } }];
`);
	const melden = wf.aufruf('Team informieren', [2420, 100], 'EPA SW Benachrichtigen', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', ''],
		['team_id', 'string', `={{ ${C}.benachrichtigung.team_id }}`],
		['channel_id', 'string', `={{ ${C}.benachrichtigung.channel_id }}`],
		['kanal', 'string', `={{ ${C}.benachrichtigung.kanal }}`],
		['chat_id', 'string', `={{ ${C}.benachrichtigung.chat_id || '' }}`],
		['telegram_workflow_id', 'string', `={{ ${C}.benachrichtigung.telegram_workflow_id || '' }}`],
		['nachricht_html', 'string', "={{ $('Meldung bauen').first().json.html }}"],
		['anlass', 'string', 'angebot_nachfassen'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const fortDaten = wf.code('Fortschreiben (Daten)', [2640, 100], ['angebote'], `
const c = ${C};
const z = ${Z};
const m = $('Meldung bauen').first().json;
// Entwurf nicht angelegt: Runde zählt trotzdem (das Team wurde informiert), damit nicht stündlich neu versucht wird.
return [{ json: { ...angebote.nachNachfassen({ zeile: z, angebote: c.angebote, cfg: c, jetzt: ${ENT}.jetzt, entwurf_id: m.entwurf_id, aufbewahrung_tage: c.aufbewahrung_tage }), grund: m.ok ? '' : 'entwurf_fehlgeschlagen' } }];
`);
	const fort = wf.tabelle('Angebot fortschreiben', [2860, 100], 'update', 'epa_angebote', {
		bedingungen: [['id', 'eq', `={{ ${Z}.id }}`], ['status', 'eq', 'offen']],
	}, { alwaysOutputData: true });
	const fortAudit = wf.aufruf('Audit: nachgefasst', [3080, 100], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${Z}.kunde_id }}`],
		['vorgangs_id', 'string', ''],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', "={{ $('Meldung bauen').first().json.ok ? 'Angebot: Nachfass-Entwurf angelegt' : 'Angebot: Nachfass-Entwurf fehlgeschlagen' }}"],
		['ausloeser', 'string', 'Cronjob'],
		['details', 'object', `={{ { angebot_id: ${Z}.angebot_id, nachfass_nr: ${ENT}.nr } }}`],
		['referenz', 'string', `={{ ${Z}.angebot_id }}`],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });

	const ergebnis = wf.code('Ergebnis melden', [3300, 0], [], `
const d = ${ENT};
return [{ json: { angebot_id: $('Bei Aufruf').first().json.angebot_id, weg: d.weg, grund: d.grund } }];
`);

	wf.kette(trigger, lesen, config, vorplanen, verlaufFrage);
	wf.verbinde(verlaufFrage, verlauf, 0);
	wf.verbinde(verlaufFrage, entscheiden, 1);
	wf.kette(verlauf, entscheiden, weiche);
	wf.verbinde(weiche, abschlussDaten, 0);
	wf.verbinde(weiche, bauen, 1);
	wf.verbinde(weiche, ergebnis, 2);
	wf.kette(abschlussDaten, abschluss, abschlussAudit, ergebnis);
	wf.kette(bauen, anlegen, karte, melden, fortDaten, fort, fortAudit, ergebnis);
	return wf;
};
