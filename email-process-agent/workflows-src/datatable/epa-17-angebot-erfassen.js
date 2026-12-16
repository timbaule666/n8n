'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const C = "$('Config laden').first().json.config";
const PROP_FREIGABE = 'String {00020329-0000-0000-C000-000000000046} Name EPA-Freigabe-ID';

module.exports = function () {
	const wf = new Workflow('EPA-17 Angebot erfassen');

	wf.notiz('Notiz Zweck', [-80, -440], [
		'## EPA-17 Angebot erfassen',
		'**Zweck:** Merkt sich das erste Angebot, das ein Mitarbeiter zu einer Anfrage verschickt, damit „EPA-18 Angebote nachfassen“ nach X Werktagen ohne Antwort einen Nachfass-Entwurf anlegt.',
		'**Trigger:** Aufruf durch die Postfach-Kopie des Kunden für jede neu gesendete Mail (Auslöser „Neue Mail in Gesendete Elemente“). Läuft nur, wenn wirklich etwas gesendet wurde.',
		'**Prüfungen (src/angebote.js):** Nachfassen für den Kunden eingeschaltet (config.angebote) → Mail gehört zu einem Vorgang (gleicher Mailverlauf, conversationId) der eingestellten Vorgangsart → nicht vom Agenten selbst (Freigabe-Kennung) → an den Kunden des Vorgangs → noch kein Angebot gemerkt (nur das erste) → ist ein Angebot (feste Regeln: Wort Angebot mit Betrag in Euro oder Angebots-Anhang, Betrag mit Preiswort, Anhang „Angebot“).',
		'**Ergebnis:** Zeile in epa_angebote (Status offen, faellig_am = X Werktage später) und Audit-Eintrag. Sonst passiert nichts. Der Vorgang selbst wird nicht verändert.',
		'**Datenschutz:** Gespeichert werden nur Kennungen und Zeiten, kein Mailinhalt.',
	].join('\n'), { breite: 820, hoehe: 340 });

	const trigger = wf.trigger('Bei Aufruf', [0, 0], [
		['postfach', 'string'],
		['mail', 'object'],
		['anhaenge', 'array'],
	]);
	const config = wf.aufruf('Config laden', [220, 0], 'EPA SW Config laden', [
		['kunde_id', 'string', ''],
		['postfach', 'string', '={{ $json.postfach }}'],
	]);
	const aktiv = wf.node('Nachfassen eingeschaltet?', 'n8n-nodes-base.if', [440, 0], {
		conditions: bedingungen([bedingung(`={{ Boolean(${C}.angebote && $('Bei Aufruf').first().json.mail && $('Bei Aufruf').first().json.mail.conversationId) }}`, { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const vorgang = wf.tabelle('Vorgang zum Verlauf lesen', [660, -100], 'get', 'epa_vorgaenge', {
		bedingungen: [
			['conversation_id', 'eq', "={{ $('Bei Aufruf').first().json.mail.conversationId }}"],
			['kunde_id', 'eq', `={{ ${C}.kunde_id }}`],
		],
	}, { alwaysOutputData: true });
	const vorhanden = wf.tabelle('Gemerkte Angebote lesen', [880, -100], 'get', 'epa_angebote', {
		bedingungen: [
			['vorgangs_id', 'eq', "={{ $json.vorgangs_id || '__kein_vorgang__' }}"],
			['kunde_id', 'eq', `={{ ${C}.kunde_id }}`],
		],
	}, { alwaysOutputData: true });
	const pruefen = wf.code('Prüfen', [1100, -100], ['angebote', 'fristen'], `
const c = ${C};
const e = $('Bei Aufruf').first().json;
const da = (n) => { const j = $(n).first().json; return j && j.id !== undefined ? j : null; };
const vorgang = da('Vorgang zum Verlauf lesen');
const vorhandene = $('Gemerkte Angebote lesen').all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const p = angebote.erfassungPruefen({ angebote: c.angebote, vorgang, mail: e.mail, anhaenge: e.anhaenge || [], vorhandene, propId: ${JSON.stringify(PROP_FREIGABE)} });
if (!p.erfassen) return [{ json: { erfassen: false, grund: p.grund, vorgangs_id: vorgang ? vorgang.vorgangs_id : null } }];
const zeile = angebote.neueZeile({ kunde_id: c.kunde_id, vorgang, mail: e.mail, angebote: c.angebote, cfg: c, fristen, angebot_id: 'A-' + require('crypto').randomUUID() });
return [{ json: { erfassen: true, grund: p.grund, gruende: p.gruende, zeile } }];
`);
	const erfassen = wf.node('Angebot merken?', 'n8n-nodes-base.if', [1320, -100], {
		conditions: bedingungen([bedingung('={{ $json.erfassen }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const zeileDaten = wf.code('Angebot merken (Daten)', [1540, -200], [], `
return [{ json: $('Prüfen').first().json.zeile }];
`);
	const merken = wf.tabelle('Angebot merken', [1760, -200], 'insert', 'epa_angebote');
	const audit = wf.aufruf('Audit schreiben', [1980, -200], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', "={{ $('Prüfen').first().json.zeile.kunde_id }}"],
		['vorgangs_id', 'string', "={{ $('Prüfen').first().json.zeile.vorgangs_id }}"],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', 'Angebot verschickt – Nachfassen geplant'],
		['ausloeser', 'string', 'System'],
		['details', 'object', "={{ { angebot_id: $('Prüfen').first().json.zeile.angebot_id, faellig_am: $('Prüfen').first().json.zeile.faellig_am, erkannt: $('Prüfen').first().json.gruende } }}"],
		['referenz', 'string', "={{ $('Prüfen').first().json.zeile.angebot_id }}"],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const gemerkt = wf.code('Ergebnis: gemerkt', [2200, -200], [], `
const z = $('Prüfen').first().json.zeile;
return [{ json: { gemerkt: true, angebot_id: z.angebot_id, vorgangs_id: z.vorgangs_id, faellig_am: z.faellig_am } }];
`);
	const nicht = wf.code('Ergebnis: nicht gemerkt', [1540, 0], [], `
const p = $('Prüfen').isExecuted ? $('Prüfen').first().json : { grund: 'aus' };
return [{ json: { gemerkt: false, grund: p.grund, vorgangs_id: p.vorgangs_id || null } }];
`);

	wf.kette(trigger, config, aktiv);
	wf.verbinde(aktiv, vorgang, 0);
	wf.verbinde(aktiv, nicht, 1);
	wf.kette(vorgang, vorhanden, pruefen, erfassen);
	wf.verbinde(erfassen, zeileDaten, 0);
	wf.verbinde(erfassen, nicht, 1);
	wf.kette(zeileDaten, merken, audit, gemerkt);
	return wf;
};
