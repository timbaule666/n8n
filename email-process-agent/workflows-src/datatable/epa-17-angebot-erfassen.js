'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

const C = "$('Config laden').first().json.config";
const PROP_FREIGABE = 'String {00020329-0000-0000-C000-000000000046} Name EPA-Freigabe-ID';

module.exports = function () {
	const wf = new Workflow('EPA-17 Angebot erfassen');

	wf.notiz('Notiz Zweck', [-80, -440], [
		'## EPA-17 Angebot erfassen',
		'**Zweck:** Merkt sich jedes Angebot, das ein Mitarbeiter aus Outlook an jemanden außerhalb der Firma verschickt, damit „EPA-18 Angebote nachfassen“ spätestens nach X Tagen ohne Antwort einen Nachfass-Entwurf anlegt.',
		'**Eigener Ablauf:** unabhängig von den Vorgängen des Agenten und vom normalen Nachfassen (EPA-04). Es wird nichts an Vorgängen geändert.',
		'**Trigger:** Aufruf durch die Postfach-Kopie des Kunden für jede neu gesendete Mail (Auslöser „Neue Mail in Gesendete Elemente“). Läuft nur, wenn wirklich etwas gesendet wurde.',
		'**Prüfungen (src/angebote.js):** Nachfassen für den Kunden eingeschaltet (config.angebote) → nicht vom Agenten selbst (Freigabe-Kennung) → mindestens ein Empfänger außerhalb der eigenen Domain → in diesem Mailverlauf noch kein Angebot gemerkt (nur das erste) → ist ein Angebot (feste Regeln: Wort Angebot mit Betrag in Euro oder Angebots-Anhang, Betrag mit Preiswort, Anhang „Angebot“).',
		'**Ergebnis:** Zeile in epa_angebote (Status offen, faellig_am = spätestens X Tage später) und Audit-Eintrag. Sonst passiert nichts.',
		'**Datenschutz:** Gespeichert werden Kennungen, Zeiten, Empfänger und Betreff (für Entwurf und Meldung), kein Mailinhalt. Löschung nach der Aufbewahrungsfrist (EPA-18).',
	].join('\n'), { breite: 820, hoehe: 360 });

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
	const vorhanden = wf.tabelle('Gemerkte Angebote lesen', [660, -100], 'get', 'epa_angebote', {
		bedingungen: [
			['conversation_id', 'eq', "={{ $('Bei Aufruf').first().json.mail.conversationId }}"],
			['kunde_id', 'eq', `={{ ${C}.kunde_id }}`],
		],
	}, { alwaysOutputData: true });
	const pruefen = wf.code('Prüfen', [880, -100], ['angebote'], `
const c = ${C};
const e = $('Bei Aufruf').first().json;
const vorhandene = $('Gemerkte Angebote lesen').all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const p = angebote.erfassungPruefen({ angebote: c.angebote, postfach: c.postfach, mail: e.mail, anhaenge: e.anhaenge || [], vorhandene, propId: ${JSON.stringify(PROP_FREIGABE)} });
if (!p.erfassen) return [{ json: { erfassen: false, grund: p.grund } }];
const zeile = angebote.neueZeile({ kunde_id: c.kunde_id, mail: e.mail, empfaenger: p.empfaenger, angebote: c.angebote, cfg: c, angebot_id: 'A-' + require('crypto').randomUUID() });
return [{ json: { erfassen: true, grund: p.grund, gruende: p.gruende, zeile } }];
`);
	const erfassen = wf.node('Angebot merken?', 'n8n-nodes-base.if', [1100, -100], {
		conditions: bedingungen([bedingung('={{ $json.erfassen }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const zeileDaten = wf.code('Angebot merken (Daten)', [1320, -200], [], `
return [{ json: $('Prüfen').first().json.zeile }];
`);
	const merken = wf.tabelle('Angebot merken', [1540, -200], 'insert', 'epa_angebote');
	const audit = wf.aufruf('Audit schreiben', [1760, -200], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', "={{ $('Prüfen').first().json.zeile.kunde_id }}"],
		['vorgangs_id', 'string', ''],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', 'Angebot verschickt – Nachfassen geplant'],
		['ausloeser', 'string', 'System'],
		['details', 'object', "={{ { angebot_id: $('Prüfen').first().json.zeile.angebot_id, faellig_am: $('Prüfen').first().json.zeile.faellig_am, erkannt: $('Prüfen').first().json.gruende } }}"],
		['referenz', 'string', "={{ $('Prüfen').first().json.zeile.angebot_id }}"],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const gemerkt = wf.code('Ergebnis: gemerkt', [1980, -200], [], `
const z = $('Prüfen').first().json.zeile;
return [{ json: { gemerkt: true, angebot_id: z.angebot_id, faellig_am: z.faellig_am } }];
`);
	const nicht = wf.code('Ergebnis: nicht gemerkt', [1320, 0], [], `
const p = $('Prüfen').isExecuted ? $('Prüfen').first().json : { grund: 'aus' };
return [{ json: { gemerkt: false, grund: p.grund } }];
`);

	wf.kette(trigger, config, aktiv);
	wf.verbinde(aktiv, vorhanden, 0);
	wf.verbinde(aktiv, nicht, 1);
	wf.kette(vorhanden, pruefen, erfassen);
	wf.verbinde(erfassen, zeileDaten, 0);
	wf.verbinde(erfassen, nicht, 1);
	wf.kette(zeileDaten, merken, audit, gemerkt);
	return wf;
};
