'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const C = "$('Config laden').first().json.config";
const Z = "$('Angebot lesen').first().json";
const ENT = "$('Entscheiden').first().json";

module.exports = function () {
	const wf = new Workflow('EPA SW Angebot nachfassen');

	wf.notiz('Notiz Zweck', [-80, -460], [
		'## EPA SW Angebot nachfassen',
		'**Zweck:** Bearbeitet ein gemerktes Angebot (epa_angebote, Status offen), dessen Nachfass-Termin erreicht ist.',
		'**Trigger:** Aufruf durch EPA-18 je fälligem Angebot (Eingaben angebot_id, jetzt).',
		'**Ablauf:** Config und Vorgang lesen → Mailverlauf über die Postfach-Kopie lesen (verlauf_pruefen) → hat der Kunde nach dem Angebot geantwortet, ist das Angebot „beantwortet“ (kein Nachfassen) → sonst, in der Geschäftszeit des Kunden: Nachfass-Text (feste Vorlage, src/angebote.js) als Entwurf im Mailverlauf anlegen, Meldung in „2 Rückfragen“ (Anlass angebot_nachfassen), Zeile fortschreiben (nachfass_nr; nach der letzten Runde „nachgefasst“).',
		'**Nie automatisch senden:** Der Mitarbeiter prüft den Entwurf in Outlook und sendet selbst. Der Entwurf trägt die Freigabe-Kennung (angebot_id), damit EPA-17 ihn nach dem Senden nicht als neues Angebot zählt.',
		'**Fehler:** Kann der Verlauf nicht gelesen werden, wird nichts angelegt; der nächste Lauf versucht es erneut.',
	].join('\n'), { breite: 840, hoehe: 340 });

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
	const vorgang = wf.tabelle('Vorgang lesen', [660, 0], 'get', 'epa_vorgaenge', {
		bedingungen: [
			['vorgangs_id', 'eq', `={{ ${Z}.vorgangs_id || '__kein_vorgang__' }}`],
			['kunde_id', 'eq', `={{ ${Z}.kunde_id || '__kein_kunde__' }}`],
		],
	}, { alwaysOutputData: true });
	const vorplanen = wf.code('Vorplanen', [880, 0], [], `
const z = ${Z};
const c = ($('Config laden').first().json || {}).config || null;
const v = $('Vorgang lesen').first().json;
const offen = z && z.id !== undefined && z.status === 'offen';
const bereit = offen && c && c.angebote && v && v.id !== undefined && c.postfach_workflow_id;
return [{ json: { verlauf: Boolean(bereit), postfach: c ? c.postfach : '', postfach_workflow_id: c ? c.postfach_workflow_id : '', conversation_id: offen ? z.conversation_id : '' } }];
`);
	const verlaufFrage = wf.node('Verlauf lesen?', 'n8n-nodes-base.if', [1100, 0], {
		conditions: bedingungen([bedingung('={{ $json.verlauf }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const verlauf = wf.aufrufDynamisch('Verlauf prüfen', [1320, -100], '={{ $json.postfach_workflow_id }}', [
		['aktion', 'string', 'verlauf_pruefen'],
		['postfach', 'string', '={{ $json.postfach }}'],
		['graph_id', 'string', ''],
		['vorgangs_id', 'string', `={{ ${Z}.vorgangs_id }}`],
		['daten', 'string', '={{ $json.conversation_id }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const entscheiden = wf.code('Entscheiden', [1540, 0], ['angebote', 'fristen', 'datenTabellen'], `
const z = ${Z};
const e = $('Bei Aufruf').first().json;
const jetzt = e.jetzt && Number.isFinite(new Date(e.jetzt).getTime()) ? new Date(e.jetzt).toISOString() : new Date().toISOString();
const c = ($('Config laden').first().json || {}).config || null;
const vRoh = $('Vorgang lesen').first().json;
const vorgang = vRoh && vRoh.id !== undefined ? datenTabellen.zeileLesen(vRoh, 'epa_vorgaenge') : null;
const zeile = z && z.id !== undefined ? z : null;
if (!zeile) return [{ json: { weg: 'warten', grund: 'nicht_gefunden', jetzt } }];
// Config nicht ladbar (z. B. kurz nicht erreichbar): nichts beenden, nächster Lauf versucht es erneut.
if (!c) return [{ json: { weg: 'warten', grund: 'config_fehlt', jetzt } }];
let beantwortet = false;
if ($('Verlauf prüfen').isExecuted) {
	const r = $('Verlauf prüfen').first().json || {};
	// Verlauf nicht lesbar: lieber nichts tun als ohne Prüfung nachfassen (nächster Lauf versucht es erneut).
	if (r.ok !== true) return [{ json: { weg: 'warten', grund: 'verlauf_nicht_lesbar', jetzt } }];
	beantwortet = angebote.antwortErhalten(r.nachrichten, c.postfach, zeile.gesendet_am);
} else if (c.angebote && vorgang && zeile.status === 'offen') {
	// Ohne Postfach-Kopie kein Verlauf und kein Entwurf möglich: nicht ungeprüft nachfassen.
	return [{ json: { weg: 'warten', grund: 'verlauf_nicht_geprueft', jetzt } }];
}
const im_dienst = fristen.istGeschaeftszeit(jetzt, c);
const d = angebote.entscheiden({ zeile, angebote: c.angebote, vorgang, jetzt, im_dienst, beantwortet });
if (d.weg === 'beantwortet' || d.weg === 'beenden') {
	if (zeile.status !== 'offen') return [{ json: { weg: 'warten', grund: d.grund, jetzt } }];
	return [{ json: { weg: 'abschliessen', grund: d.grund, jetzt, aenderung: { status: d.weg === 'beantwortet' ? angebote.STATUS.BEANTWORTET : angebote.STATUS.BEENDET, grund: d.grund, ...angebote.abschluss(jetzt, c.aufbewahrung_tage) } } }];
}
if (d.weg !== 'nachfassen') return [{ json: { weg: 'warten', grund: d.grund, jetzt } }];
const nr = Number(zeile.nachfass_nr || 0) + 1;
return [{ json: { weg: 'nachfassen', grund: d.grund, jetzt, nr } }];
`);
	const weiche = wf.node('Weiter', 'n8n-nodes-base.switch', [1760, 0], {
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
	const abschlussDaten = wf.code('Abschluss (Daten)', [1980, -200], [], `
return [{ json: ${ENT}.aenderung }];
`);
	const abschluss = wf.tabelle('Angebot abschließen', [2200, -200], 'update', 'epa_angebote', {
		bedingungen: [['id', 'eq', `={{ ${Z}.id }}`], ['status', 'eq', 'offen']],
	}, { alwaysOutputData: true });
	const abschlussAudit = wf.aufruf('Audit: abgeschlossen', [2420, -200], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${Z}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${Z}.vorgangs_id }}`],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', `={{ ${ENT}.aenderung.status === 'beantwortet' ? 'Angebot beantwortet – kein Nachfassen' : 'Angebot: Nachfassen beendet' }}`],
		['ausloeser', 'string', 'Cronjob'],
		['details', 'object', `={{ { angebot_id: ${Z}.angebot_id, grund: ${ENT}.grund } }}`],
		['referenz', 'string', `={{ ${Z}.angebot_id }}`],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });

	// ---------------------------------------------------------------- nachfassen
	const bauen = wf.code('Nachfass-Text bauen', [1980, 100], ['angebote', 'entwurf', 'datenTabellen'], `
const c = ${C};
const z = ${Z};
const v = datenTabellen.zeileLesen($('Vorgang lesen').first().json, 'epa_vorgaenge');
const cfg = entwurf.sprachConfig(c, v.sprache);
const name = entwurf.ansprechpartner(v.extrahierte_daten, (c.vorgangstypen || {})[v.vorgangstyp] || [], v.absender_name);
const referenz = c.vorgangsnummer_im_betreff === true ? '' : entwurf.referenzZeile(v.vorgangs_id, c, v.sprache);
const t = angebote.nachfassText({ config: cfg, name, gesendet_am: z.gesendet_am, zone: c.zeitzone, referenz, nr: ${ENT}.nr, entwurf });
// Antwort auf die letzte Mail des Kunden: so liegt der Entwurf im Verlauf und geht an den Kunden.
return [{ json: { html: t.html, message_id: v.letzte_message_id || v.erste_message_id, betreff_mit_id: c.vorgangsnummer_im_betreff === true } }];
`);
	const anlegen = wf.aufrufDynamisch('Nachfass-Entwurf anlegen', [2200, 100], `={{ ${C}.postfach_workflow_id }}`, [
		['aktion', 'string', 'entwurf_anlegen'],
		['postfach', 'string', `={{ ${C}.postfach }}`],
		['graph_id', 'string', ''],
		['internet_message_id', 'string', '={{ $json.message_id }}'],
		['entwurf_id', 'string', ''],
		['freigabe_id', 'string', `={{ ${Z}.angebot_id }}`],
		['vorgangs_id', 'string', `={{ ${Z}.vorgangs_id }}`],
		['html', 'string', '={{ $json.html }}'],
		['betreff_mit_id', 'boolean', '={{ $json.betreff_mit_id }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const karte = wf.code('Meldung bauen', [2420, 100], ['angebote', 'datenTabellen'], `
const c = ${C};
const z = ${Z};
const r = $input.first().json || {};
const v = datenTabellen.zeileLesen($('Vorgang lesen').first().json, 'epa_vorgaenge');
const ok = Boolean(r.entwurf_id);
const html = angebote.karteHtml({ vorgang: v, gesendet_am: z.gesendet_am, zone: c.zeitzone, tage: c.angebote.tage, nr: ${ENT}.nr, anzahl: c.angebote.anzahl, entwurf_link: r.web_link, entwurf_ok: ok });
return [{ json: { html, entwurf_id: ok ? r.entwurf_id : '', ok } }];
`);
	const melden = wf.aufruf('Team informieren', [2640, 100], 'EPA SW Benachrichtigen', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${Z}.vorgangs_id }}`],
		['team_id', 'string', `={{ ${C}.benachrichtigung.team_id }}`],
		['channel_id', 'string', `={{ ${C}.benachrichtigung.channel_id }}`],
		['kanal', 'string', `={{ ${C}.benachrichtigung.kanal }}`],
		['chat_id', 'string', `={{ ${C}.benachrichtigung.chat_id || '' }}`],
		['telegram_workflow_id', 'string', `={{ ${C}.benachrichtigung.telegram_workflow_id || '' }}`],
		['nachricht_html', 'string', "={{ $('Meldung bauen').first().json.html }}"],
		['anlass', 'string', 'angebot_nachfassen'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const fortDaten = wf.code('Fortschreiben (Daten)', [2860, 100], ['angebote', 'fristen'], `
const c = ${C};
const z = ${Z};
const m = $('Meldung bauen').first().json;
// Entwurf nicht angelegt: Runde zählt trotzdem (das Team wurde informiert), damit nicht stündlich neu versucht wird.
return [{ json: { ...angebote.nachNachfassen({ zeile: z, angebote: c.angebote, cfg: c, fristen, jetzt: ${ENT}.jetzt, entwurf_id: m.entwurf_id, aufbewahrung_tage: c.aufbewahrung_tage }), grund: m.ok ? '' : 'entwurf_fehlgeschlagen' } }];
`);
	const fort = wf.tabelle('Angebot fortschreiben', [3080, 100], 'update', 'epa_angebote', {
		bedingungen: [['id', 'eq', `={{ ${Z}.id }}`], ['status', 'eq', 'offen']],
	}, { alwaysOutputData: true });
	const fortAudit = wf.aufruf('Audit: nachgefasst', [3300, 100], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${Z}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${Z}.vorgangs_id }}`],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', "={{ $('Meldung bauen').first().json.ok ? 'Angebot: Nachfass-Entwurf angelegt' : 'Angebot: Nachfass-Entwurf fehlgeschlagen' }}"],
		['ausloeser', 'string', 'Cronjob'],
		['details', 'object', `={{ { angebot_id: ${Z}.angebot_id, nachfass_nr: ${ENT}.nr } }}`],
		['referenz', 'string', `={{ ${Z}.angebot_id }}`],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });

	const ergebnis = wf.code('Ergebnis melden', [3520, 0], [], `
const d = ${ENT};
return [{ json: { angebot_id: $('Bei Aufruf').first().json.angebot_id, weg: d.weg, grund: d.grund } }];
`);

	wf.kette(trigger, lesen, config, vorgang, vorplanen, verlaufFrage);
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
