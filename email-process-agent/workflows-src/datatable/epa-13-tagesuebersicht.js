'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');
const { LINK_TAGE, GRUPPEN } = require('../../src/uebersicht');

// Alle Status, die auf der Übersicht erscheinen (Abgeschlossen und Ignoriert nicht).
const OFFENE_STATUS = GRUPPEN.flatMap((g) => g.status);

module.exports = function () {
	const wf = new Workflow('EPA-13 Tagesbericht');
	wf.settings.timezone = 'Europe/Berlin';
	// Die Meldungen können einen Klartext-Link enthalten: erfolgreiche Ausführungen nicht speichern.
	wf.settings.saveDataSuccessExecution = 'none';

	wf.notiz('Notiz Zweck', [-120, -560], [
		'## EPA-13 Tagesbericht',
		'**Zweck:** Je aktivem Kunden 10 Minuten vor Ende seiner Geschäftszeit eine Teams-Karte "Tagesbericht" (Kanal Systemmeldungen): Emails heute eingegangen, aufgeteilt nach Vorgangsart (Namen aus config.vorgangsarten), Kundenantworten und aussortierten Mails (ohne eigene Mails und Duplikate), darunter vier Kacheln wie die Outlook-Markierungen: Rot Rückfrage freigeben, Gelb Warte auf Antwort, Grün Angaben vollständig (jeweils aktueller Stand), Blau Erledigt (heute auf "Abgeschlossen" gesetzt). Darunter: Vergleich mit dem vorherigen Geschäftstag (eingegangen, erledigt), Ø Zeit vom Eingang bis Angaben vollständig (heute vollständig gewordene Vorgänge), Hinweis auf "Bitte ansehen" und Knöpfe in die Kanäle "2 Rückfragen" und "1 Vollständige Anfragen".',
		'**Quelle:** epa_audit_log der letzten 14 Tage (Zeitzone des Kunden) und die offenen Vorgänge. Keine Mailinhalte, keine Absender auf der Karte.',
		'**Zeitplan:** Mo–Sa stündlich um :50 von 13:50 bis 19:50 (Europe/Berlin). Gesendet wird pro Kunde nur im Lauf, der zu "geschaeftszeiten.bis − 10 Min" passt (src/fristen.js tagesberichtFaellig), und nur an seinen Geschäftstagen (Feiertage beachtet). Bei 17:00 also um 16:50. Geschäftsende außerhalb 14:00–20:00 bekommt keinen automatischen Bericht. Manuell gestartet: sofort an alle aktiven Kunden.',
		`**Link:** nur bei eingeschalteter Übersichtsseite (src/uebersicht.js SEITE_AKTIV, zurzeit aus): dann je Lauf und Kunde ein neuer Schlüssel, gespeichert nur als SHA-256-Hash in epa_uebersicht_zugaenge, gültig ${LINK_TAGE} Tage.`,
		'**Trigger:** Zeitplan oder manuell. Keine Credentials nötig (Versand über EPA SW Benachrichtigen).',
	].join('\n'), { breite: 900, hoehe: 340 });

	const zeitplan = wf.node('Stündlich :50 (Mo–Sa)', 'n8n-nodes-base.scheduleTrigger', [0, -100], {
		rule: { interval: [{ field: 'cronExpression', expression: '50 13-19 * * 1-6' }] },
	});
	const manuell = wf.node('Manuell starten', 'n8n-nodes-base.manualTrigger', [0, 100], {});
	const vorbereiten = wf.code('Lauf vorbereiten', [220, 0], [], `
return [{ json: { jetzt: new Date().toISOString(), manuell: $('Manuell starten').isExecuted } }];
`);
	const einmal = { alwaysOutputData: true, executeOnce: true };
	const configs = wf.tabelle('Configs lesen', [440, 0], 'get', 'epa_config_allgemein', { bedingungen: [['aktiv', 'isTrue']], alle: true }, einmal);
	const felder = wf.tabelle('Pflichtfelder lesen', [660, 0], 'get', 'epa_config_pflichtfelder', { bedingungen: [['aktiv', 'isTrue']], alle: true }, einmal);
	const faellig = wf.code('Fällige Kunden', [880, 0], ['configValidator', 'fristen'], `
const l = $('Lauf vorbereiten').first().json;
const zeilen = (n) => $(n).all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const pflicht = zeilen('Pflichtfelder lesen');
const kunden = [];
for (const a of zeilen('Configs lesen')) {
	const r = configValidator.validiereConfig(a, pflicht.filter((p) => p.kunde_id === a.kunde_id), { zeitzoneGueltig: (zone) => DateTime.now().setZone(zone).isValid });
	if (!r.gueltig) continue;
	const f = fristen.tagesberichtFaellig(l.jetzt, r.config);
	if (l.manuell || f.faellig) kunden.push({ kunde_id: r.config.kunde_id, tag_start: f.tag_start, vortag_start: f.vortag_start, vortag_ende: f.vortag_ende });
}
// Audit-Log ab 14 Tagen vor dem frühesten Tagesbeginn lesen: Vortag und Anlage der heute vollständigen Vorgänge (Ø Dauer).
const frueh = kunden.map((k) => k.tag_start).sort()[0];
const ab = frueh ? new Date(new Date(frueh).getTime() - 14 * 86400000).toISOString() : null;
return [{ json: { kunden, ab, heute_ab: frueh || null, keiner: kunden.length === 0 } }];
`);
	const jemand = wf.node('Bericht fällig?', 'n8n-nodes-base.if', [1100, 0], {
		conditions: bedingungen([bedingung('={{ $json.keiner }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const audit = wf.tabelle('Audit der letzten Tage lesen', [1320, 100], 'get', 'epa_audit_log', {
		bedingungen: [['createdAt', 'gte', "={{ $('Fällige Kunden').first().json.ab }}"]],
		alle: true,
	}, einmal);
	const vorgaenge = wf.tabelle('Offene Vorgänge lesen', [1540, 100], 'get', 'epa_vorgaenge', {
		bedingungen: OFFENE_STATUS.map((s) => ['status', 'eq', s]),
		match: 'anyCondition',
		alle: true,
	}, einmal);
	const neue = wf.tabelle('Neue Vorgänge von heute lesen', [1650, 220], 'get', 'epa_vorgaenge', {
		bedingungen: [['createdAt', 'gte', "={{ $('Fällige Kunden').first().json.heute_ab }}"]],
		alle: true,
	}, einmal);
	const freigaben = wf.tabelle('Offene Freigaben lesen', [1760, 100], 'get', 'epa_freigaben', { bedingungen: [['status', 'eq', 'offen']], alle: true }, einmal);
	const bauen = wf.code('Tagesberichte bauen', [1980, 100], ['configValidator', 'freigabe', 'uebersicht'], `
const crypto = require('crypto');
const l = $('Lauf vorbereiten').first().json;
const zeilen = (n) => $(n).all().map((i) => i.json).filter((z) => z && z.id !== undefined);
const pflicht = zeilen('Pflichtfelder lesen');
const audit = zeilen('Audit der letzten Tage lesen');
const vorgaenge = zeilen('Offene Vorgänge lesen');
const freigaben = zeilen('Offene Freigaben lesen');
const neue = zeilen('Neue Vorgänge von heute lesen');
const faellig = {};
for (const k of $('Fällige Kunden').first().json.kunden) faellig[k.kunde_id] = k;
const aus = [];
for (const a of zeilen('Configs lesen')) {
	const k = faellig[a.kunde_id];
	if (!k) continue;
	const r = configValidator.validiereConfig(a, pflicht.filter((p) => p.kunde_id === a.kunde_id), { zeitzoneGueltig: (zone) => DateTime.now().setZone(zone).isValid });
	if (!r.gueltig) continue;
	const c = r.config;
	const gruppen = uebersicht.gruppieren({
		kunde_id: c.kunde_id,
		vorgaenge: vorgaenge.filter((v) => v.kunde_id === c.kunde_id),
		freigaben: freigaben.filter((f) => f.kunde_id === c.kunde_id),
		felder: pflicht.filter((p) => p.kunde_id === c.kunde_id),
		jetzt: l.jetzt,
	});
	const zahlen = uebersicht.tagesberichtZahlen({ kunde_id: c.kunde_id, audit, gruppen, tag_start: k.tag_start, vortag_start: k.vortag_start, vortag_ende: k.vortag_ende, neue_vorgaenge: neue, vorgangsarten: c.vorgangsarten, aktive_typen: c.aktive_vorgangstypen });
	// Übersichtsseite aus (uebersicht.SEITE_AKTIV): kein Link, kein Zugang.
	const t = uebersicht.SEITE_AKTIV ? uebersicht.tokenErzeugen(crypto) : null;
	const zugang = t ? uebersicht.zugangZeile({ kunde_id: c.kunde_id, hash: t.hash, jetzt: l.jetzt }) : null;
	const url = t ? uebersicht.link(freigabe.basisUrl($execution.resumeUrl, c.freigabe_basis_url), t.token) : null;
	const b = c.benachrichtigung || {};
	aus.push({ json: {
		kunde_id: c.kunde_id,
		zugang,
		zahlen,
		kanal: { kanal: b.kanal || 'teams', team_id: b.team_id || '', channel_id: b.channel_id || '', chat_id: b.chat_id || '', telegram_workflow_id: b.telegram_workflow_id || '' },
		nachricht_html: uebersicht.tagesbericht({ zahlen, jetzt: l.jetzt, zone: c.zeitzone, link: url, teams: { team_id: b.team_id, kanaele: c.kanaele } }),
	} });
}
return aus.length ? aus : [{ json: { leer: true } }];
`);
	const vorhanden = wf.node('Kunden vorhanden?', 'n8n-nodes-base.if', [2200, 100], {
		conditions: bedingungen([bedingung('={{ $json.leer }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const zugangDaten = wf.code('Zugänge vorbereiten', [2420, 200], [], `
// Ohne Übersichtsseite gibt es keine Zugänge: dann wird "Zugänge speichern" übersprungen.
const z = $input.all().map((i) => i.json.zugang).filter(Boolean);
return z.length ? z.map((j) => ({ json: j })) : [{ json: { kein_zugang: true } }];
`);
	// Erst speichern, dann senden: Ein Link in Teams funktioniert immer.
	const zugangFrage = wf.node('Zugänge anlegen?', 'n8n-nodes-base.if', [2640, 200], {
		conditions: bedingungen([bedingung('={{ $json.kein_zugang }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const zugangSpeichern = wf.tabelle('Zugänge speichern', [2860, 300], 'insert', 'epa_uebersicht_zugaenge');
	const meldungen = wf.code('Meldungen', [3080, 200], [], `
const alle = $('Tagesberichte bauen').all().map((i) => i.json);
const soll = alle.filter((j) => j.zugang).length;
const gespeichert = $('Zugänge speichern').isExecuted ? $('Zugänge speichern').all().filter((i) => i.json && i.json.id !== undefined).length : 0;
if (gespeichert !== soll) throw new Error('Zugänge nicht gespeichert (' + gespeichert + ' von ' + soll + ')');
return alle.map((j) => ({ json: j }));
`);
	const senden = wf.aufruf('Tagesbericht senden', [3300, 200], 'EPA SW Benachrichtigen', [
		['kunde_id', 'string', '={{ $json.kunde_id }}'],
		['vorgangs_id', 'string', ''],
		['team_id', 'string', '={{ $json.kanal.team_id }}'],
		['channel_id', 'string', '={{ $json.kanal.channel_id }}'],
		['kanal', 'string', '={{ $json.kanal.kanal }}'],
		['chat_id', 'string', '={{ $json.kanal.chat_id }}'],
		['telegram_workflow_id', 'string', '={{ $json.kanal.telegram_workflow_id }}'],
		['nachricht_html', 'string', '={{ $json.nachricht_html }}'],
		['anlass', 'string', 'tagesbericht'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true }, 'each');
	const aufraeumen = wf.tabelle('Abgelaufene Zugänge löschen', [3520, 100], 'deleteRows', 'epa_uebersicht_zugaenge', {
		bedingungen: [['ablauf', 'lt', "={{ $('Lauf vorbereiten').first().json.jetzt }}"]],
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });
	const ergebnis = wf.code('Ergebnis', [3740, 100], [], `
const gebaut = $('Tagesberichte bauen').all().map((i) => i.json).filter((j) => !j.leer);
const gesendet = $('Tagesbericht senden').isExecuted ? $('Tagesbericht senden').all().filter((i) => i.json && i.json.gesendet === true).length : 0;
return [{ json: { ergebnis: 'lauf_beendet', kunden: gebaut.map((j) => ({ kunde_id: j.kunde_id, zahlen: j.zahlen })), gesendet } }];
`, { executeOnce: true });

	wf.kette(zeitplan, vorbereiten);
	wf.kette(manuell, vorbereiten);
	wf.kette(vorbereiten, configs, felder, faellig, jemand);
	wf.verbinde(jemand, audit, 1);
	wf.kette(audit, vorgaenge, neue, freigaben, bauen, vorhanden);
	wf.verbinde(vorhanden, aufraeumen, 0);
	wf.verbinde(vorhanden, zugangDaten, 1);
	wf.kette(zugangDaten, zugangFrage);
	wf.verbinde(zugangFrage, meldungen, 0);
	wf.verbinde(zugangFrage, zugangSpeichern, 1);
	wf.kette(zugangSpeichern, meldungen, senden, aufraeumen, ergebnis);
	return wf;
};
