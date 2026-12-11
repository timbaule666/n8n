'use strict';
const { Workflow, bedingung, bedingungen, codeDatei } = require('../../tools/lib/n8n');

const E = "$('Bei Aufruf').first().json";
const C = "$('Config laden').first().json.config";
const V = "$('Vorgang lesen').first().json.vorgang";
const Z = "$('Zusammenführen').first().json";

function weiche(wf, name, pos, ausdruck, werte) {
	return wf.node(name, 'n8n-nodes-base.switch', pos, {
		mode: 'rules',
		rules: {
			values: werte.map((w) => ({
				conditions: bedingungen([bedingung(ausdruck, { type: 'string', operation: 'equals' }, w)]),
				renameOutput: true,
				outputKey: w,
			})),
		},
		options: {},
	});
}

function wennWahr(wf, name, pos, ausdruck) {
	return wf.node(name, 'n8n-nodes-base.if', pos, {
		conditions: bedingungen([bedingung(ausdruck, { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
}

const STATUS = (wf, name, pos, neu, details, version) => wf.aufruf(name, pos, 'EPA SW Status setzen', [
	['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
	['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
	['neuer_status', 'string', neu],
	['ausloeser', 'string', 'System'],
	['details', 'object', details],
	['referenz', 'string', `={{ ${E}.referenz }}`],
	['erwartete_version', 'number', version],
	['nur_wenn_erlaubt', 'boolean', '={{ false }}'],
]);

module.exports = function () {
	const wf = new Workflow('EPA-03 Antwort verarbeiten');

	wf.notiz('Notiz Zweck', [-80, -720], [
		'## EPA-03 Antwort verarbeiten (Phase D)',
		'**Zweck:** Wertet eine Mail aus, die EPA-01 eindeutig einem bestehenden Vorgang zugeordnet hat.',
		'**Automatisch** bei "Warten auf Kunde", "Freigabe ausstehend" (offene Freigabe wird ersetzt) und "Bereit zur Bearbeitung" (Nachtrag). In allen anderen Status wird die Mail nur angehängt und gemeldet.',
		'**Merge (src/antwort.js):** Gültige vorhandene Werte werden nie überschrieben. Abweichende neue Werte werden als Konflikt vermerkt und gemeldet; neue Werte füllen nur Lücken. Jede Übernahme und jeder Konflikt steht im Audit (MERGE: Feld, alt, neu, Quelle).',
		'**Danach:** Pflichtfeld-Prüfung → "Bereit zur Bearbeitung" oder "Lücken erkannt" mit neuer Rückfrage (EPA-02; bei erreichter Rundenzahl Eskalation).',
		'**Antwort ohne Angaben** (z. B. Vertröstung): Vorgang bleibt unverändert, Frist wird um leerantwort_fristverlaengerung_stunden verlängert (nie verkürzt), Mitarbeiter wird informiert.',
		'**Trigger:** Aufruf durch EPA-01. **Eingaben:** kunde_id, vorgangs_id, mail (normalisiert), referenz. **Ausgabe:** { ergebnis, vorgangs_id }',
	].join('\n'), { breite: 900, hoehe: 420 });

	const trigger = wf.trigger('Bei Aufruf', [0, 0], [
		['kunde_id', 'string'],
		['vorgangs_id', 'string'],
		['mail', 'object'],
		['referenz', 'string'],
	]);
	const config = wf.aufruf('Config laden', [220, 0], 'EPA SW Config laden', [
		['kunde_id', 'string', '={{ $json.kunde_id }}'],
		['postfach', 'string', ''],
	]);
	const vorgang = wf.aufruf('Vorgang lesen', [440, 0], 'EPA SW Vorgang verwalten', [
		['aktion', 'string', 'lesen'],
		['kunde_id', 'string', `={{ ${E}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${E}.vorgangs_id }}`],
		['daten', 'object', '={{ {} }}'],
		['erwartete_version', 'number', '={{ null }}'],
		['referenz', 'string', `={{ ${E}.referenz }}`],
		['lock_sekunden', 'number', '={{ null }}'],
	]);
	const weg = wf.code('Weg bestimmen', [660, 0], ['fehlerklassen', 'antwort'], `
const e = $('Bei Aufruf').first().json;
const v = $input.first().json.vorgang;
if (!e.mail || !e.mail.message_id) throw fehlerklassen.epaFehler('UNGUELTIGES_FORMAT', v.vorgangs_id, 'mail.message_id fehlt');
return [{ json: { weg: antwort.wegBestimmen(v.status), status: v.status } }];
`);
	const anhaengen = wf.aufruf('Nachricht anhängen', [880, 0], 'EPA SW Vorgang verwalten', [
		['aktion', 'string', 'aktualisieren'],
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['daten', 'object', `={{ { neue_message_ids: [${E}.mail.message_id], letzte_message_id: ${E}.mail.message_id } }}`],
		['erwartete_version', 'number', `={{ ${V}.version }}`],
		['referenz', 'string', `={{ ${E}.referenz }}`],
		['lock_sekunden', 'number', '={{ null }}'],
	]);
	const verarbeiten = wf.node('Automatisch verarbeiten?', 'n8n-nodes-base.if', [1100, 0], {
		conditions: bedingungen([bedingung("={{ $('Weg bestimmen').first().json.weg }}", { type: 'string', operation: 'equals' }, 'verarbeiten')]),
		options: {},
	});

	// ---------------------------------------------------------------- nur melden
	const mNur = wf.code('Meldung: nur zugeordnet', [1320, -320], ['antwort', 'textHinweise', 'eingang'], `
const v = $('Vorgang lesen').first().json.vorgang;
const mail = $('Bei Aufruf').first().json.mail;
const config = $('Config laden').first().json.config;
const th = textHinweise.alle(mail, { antwort: true, felder: (config.vorgangstypen || {})[v.vorgangstyp] });
const art = eingang.vorgangsartName(config, v.vorgangstyp);
return [{ json: { anlass: 'antwort_gemeldet', nachricht_html: antwort.meldungAntwort({ vorgangs_id: v.vorgangs_id, vorgangsart: art, mail, entscheidung: { weg: 'nur_melden' }, alterStatus: v.status, text_hinweise: th.hinweise, storno: th.storno }), ergebnis: 'gemeldet' } }];
`);

	// ---------------------------------------------------------------- Extraktion und Merge
	const extrahieren = wf.aufruf('Daten extrahieren', [1320, 100], 'EPA SW LLM aufrufen', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['aufgabe', 'string', 'extraktion'],
		['prompt_version', 'string', `={{ ${C}.prompt_versionen.extraktion }}`],
		['profil', 'object', `={{ ${C}.llm_profil.extraktion }}`],
		['kontext', 'object', `={{ { mail: ${E}.mail, felder: (${C}.vorgangstypen[${V}.vorgangstyp] || []).map(function (f) { return f.typ === 'plz' ? Object.assign({}, f, { validierungsregel: {} }) : f; }), heute: $now.setZone(${C}.zeitzone).toISODate(), hinweise: $('Hinweise vorbereiten').first().json.hinweise } }}`],
		['fehler_als_ergebnis', 'boolean', '={{ false }}'],
	]);
	const hinweise = wf.code('Hinweise vorbereiten', [1320, -60], ['antwort', 'eingang'], `
const config = $('Config laden').first().json.config;
const v = $('Vorgang lesen').first().json.vorgang;
const mail = $('Bei Aufruf').first().json.mail;
if (!config.vorgangstypen[v.vorgangstyp]) throw new Error('[EPA:424:KONFIGURATIONSFEHLER:' + v.vorgangs_id + '] Vorgangstyp "' + v.vorgangstyp + '" fehlt in der Config');
return [{ json: { hinweise: [...antwort.extraktionsHinweise(v, config.vorgangstypen[v.vorgangstyp]), ...eingang.extraktionsHinweise(mail)] } }];
`);
	// PLZ im deutschen PLZ-Verzeichnis nachschlagen (nur fünfstellige Werte); Fehler stören die Auswertung nicht.
	const plz = wf.aufruf('PLZ nachschlagen', [1430, 100], 'EPA SW PLZ nachschlagen', [
		['plz_liste', 'array', "={{ ($json.ok && $json.ergebnis && $json.ergebnis.felder) ? Object.values($json.ergebnis.felder).map(function (e) { return e && e.wert !== null && e.wert !== undefined ? String(e.wert).replace(/\\s/g, '') : ''; }).filter(function (s) { return /^[0-9]{5}$/.test(s); }) : [] }}"],
	], { onError: 'continueRegularOutput' });
	const zusammen = wf.code('Zusammenführen', [1540, 100], ['antwort', 'pflichtfelder', 'fristen', 'eingang', 'textHinweise'], codeDatei('epa03-zusammenfuehren.js'));
	const wWeg = weiche(wf, 'Nach Merge', [1760, 100], '={{ $json.weg }}', ['auswerten', 'keine_daten', 'extraktion_fehlgeschlagen']);

	// ---------------------------------------------------------------- keine Daten (Vertröstung)
	const fristFrage = wf.node('Frist verlängern?', 'n8n-nodes-base.if', [1980, 300], {
		conditions: bedingungen([bedingung(`={{ ${Z}.frist_neu }}`, { type: 'string', operation: 'exists', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const fristSpeichern = wf.aufruf('Frist speichern', [2200, 240], 'EPA SW Vorgang verwalten', [
		['aktion', 'string', 'aktualisieren'],
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['daten', 'object', `={{ { antwort_frist: ${Z}.frist_neu } }}`],
		['erwartete_version', 'number', "={{ $('Nachricht anhängen').first().json.vorgang.version }}"],
		['referenz', 'string', `={{ ${E}.referenz }}`],
		['lock_sekunden', 'number', '={{ null }}'],
	]);
	const keineAudit = wf.aufruf('Antwort ohne Angaben protokollieren', [2420, 300], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['typ', 'string', 'SYSTEM'],
		['alt', 'string', ''],
		['neu', 'string', 'Antwort ohne verwertbare Angaben'],
		['ausloeser', 'string', 'KI'],
		['details', 'object', `={{ { message_id: ${E}.mail.message_id, frist_neu: ${Z}.frist_neu, status: ${V}.status, besonderheiten: ${Z}.besonderheiten } }}`],
		['referenz', 'string', `={{ ${E}.referenz }}`],
	]);
	const mKeine = wf.code('Meldung: keine Angaben', [2640, 300], ['antwort', 'textHinweise', 'eingang'], `
const z = $('Zusammenführen').first().json;
const v = $('Vorgang lesen').first().json.vorgang;
const config = $('Config laden').first().json.config;
const mail = $('Bei Aufruf').first().json.mail;
const fristText = z.frist_neu ? DateTime.fromISO(z.frist_neu).setZone(config.zeitzone).toFormat('dd.LL.yyyy, HH:mm') : null;
const th = textHinweise.alle(mail, { antwort: true, felder: (config.vorgangstypen || {})[v.vorgangstyp] });
const art = eingang.vorgangsartName(config, v.vorgangstyp);
let html = antwort.meldungAntwort({ vorgangs_id: v.vorgangs_id, vorgangsart: art, mail, merge: z.merge, entscheidung: { weg: 'keine_daten' }, fristNeu: fristText, text_hinweise: th.hinweise, storno: th.storno, besonderheiten: z.besonderheiten });
if (z.manipulation_hinweis) html += '<br>⚠️ ' + eingang.esc(eingang.MANIPULATION_HINWEIS);
return [{ json: { anlass: th.storno ? 'antwort_storno' : z.besonderheiten ? 'antwort_zusatzinfo' : 'antwort_keine_daten', nachricht_html: html, ergebnis: 'keine_daten' } }];
`);

	// ---------------------------------------------------------------- Extraktion fehlgeschlagen (422)
	const statusFehl = STATUS(wf, 'Status: Eskaliert (Extraktion)', [1980, 480], 'Eskaliert / Manuell',
		`={{ { grund: 'Extraktion der Antwort fehlgeschlagen', fehlercode: ${Z}.fehlercode, message_id: ${E}.mail.message_id } }}`,
		"={{ $('Nachricht anhängen').first().json.vorgang.version }}");
	const karteFehl = wf.aufruf('Warten-Karte entfernen (Fehler)', [2090, 620], 'EPA SW Freigabe-Karte', [
		['freigabe_id', 'string', `={{ ${V}.freigabe_id_aktuell || '' }}`],
		['zustand', 'string', 'beantwortet'],
		['teams_nachricht', 'string', ''],
	], { alwaysOutputData: true, onError: 'continueRegularOutput' });
	const mFehl = wf.code('Meldung: Extraktion fehlgeschlagen', [2200, 480], ['eingang'], `
const v = $('Vorgang lesen').first().json.vorgang;
const mail = $('Bei Aufruf').first().json.mail;
return [{ json: { anlass: 'extraktion_fehlgeschlagen', nachricht_html: eingang.meldungExtraktionFehlgeschlagen(v.vorgangs_id, mail, $('Zusammenführen').first().json.fehlercode), ergebnis: 'extraktion_fehlgeschlagen' } }];
`);

	// ---------------------------------------------------------------- Auswerten
	const ersetzenFrage = wennWahr(wf, 'Freigabe ersetzen?', [1980, -40], `={{ ${Z}.freigabe_ersetzen }}`);
	const ersetzenDaten = wf.code('Ersetzung vorbereiten', [2200, -120], [], `
return [{ json: { status: 'ersetzt' } }];
`);
	const ersetzen = wf.tabelle('Offene Freigabe ersetzen', [2420, -120], 'update', 'epa_freigaben', {
		bedingungen: [['freigabe_id', 'eq', `={{ ${V}.freigabe_id_aktuell }}`], ['status', 'eq', 'offen']],
	}, { alwaysOutputData: true });
	// Karte im Teams-Kanal: "↩️ Nicht mehr nötig" (nur wenn die Freigabe wirklich ersetzt wurde; sonst ändert der Baustein nichts).
	const karteErsetzt = wf.aufruf('Freigabe-Karte als ersetzt markieren', [2530, -200], 'EPA SW Freigabe-Karte', [
		['freigabe_id', 'string', `={{ ${V}.freigabe_id_aktuell }}`],
		['zustand', 'string', ''],
		['teams_nachricht', 'string', ''],
	], { alwaysOutputData: true, onError: 'continueRegularOutput' });
	const statusPruef = STATUS(wf, 'Status: In Prüfung', [2640, -40], 'In Prüfung',
		`={{ { anlass: 'Kundenantwort', message_id: ${E}.mail.message_id, vorher: ${V}.status, freigabe_ersetzt: ${Z}.freigabe_ersetzen ? ${V}.freigabe_id_aktuell : null } }}`,
		"={{ $('Nachricht anhängen').first().json.vorgang.version }}");
	const karteBeantwortet = wf.aufruf('Warten-Karte entfernen (Antwort)', [2750, 100], 'EPA SW Freigabe-Karte', [
		['freigabe_id', 'string', `={{ ${V}.freigabe_id_aktuell || '' }}`],
		['zustand', 'string', 'beantwortet'],
		['teams_nachricht', 'string', ''],
	], { alwaysOutputData: true, onError: 'continueRegularOutput' });
	const speichern = wf.aufruf('Daten speichern', [2860, -40], 'EPA SW Vorgang verwalten', [
		['aktion', 'string', 'aktualisieren'],
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['daten', 'object', `={{ ${Z}.speichern }}`],
		['erwartete_version', 'number', "={{ $('Status: In Prüfung').first().json.version }}"],
		['referenz', 'string', `={{ ${E}.referenz }}`],
		['lock_sekunden', 'number', '={{ null }}'],
	]);
	const mergeZeilen = wf.code('Merge-Audit vorbereiten', [3080, -40], [], `
const z = $('Zusammenführen').first().json;
const mail = $('Bei Aufruf').first().json.mail;
const zeilen = [
	...z.merge.uebernommen.map((u) => ({ alt: '', neu: String(u.neu), details: { feld: u.feldname, quelle: u.quelle, message_id: mail.message_id } })),
	...z.merge.konflikte_neu.map((k) => ({ alt: String(k.alt), neu: String(k.neu), details: { feld: k.feldname, quelle: k.quelle, message_id: mail.message_id, konflikt: true, uebernommen: false } })),
];
return zeilen.length ? zeilen.map((j) => ({ json: j })) : [{ json: { leer: true } }];
`);
	const mergeFrage = wf.node('Merge-Audit nötig?', 'n8n-nodes-base.if', [3300, -40], {
		conditions: bedingungen([bedingung('={{ $json.leer }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const mergeAudit = wf.aufruf('Merge protokollieren', [3520, -120], 'EPA SW Audit schreiben', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['typ', 'string', 'MERGE'],
		['alt', 'string', '={{ $json.alt }}'],
		['neu', 'string', '={{ $json.neu }}'],
		['ausloeser', 'string', 'KI'],
		['details', 'object', '={{ $json.details }}'],
		['referenz', 'string', `={{ ${E}.referenz }}`],
	], {}, 'each');
	const statusZiel = STATUS(wf, 'Status nach Antwort', [3740, -40], `={{ ${Z}.zielstatus }}`, `={{ ${Z}.details }}`,
		"={{ $('Daten speichern').first().json.vorgang.version }}");
	const lueckenFrage = wf.node('Neue Rückfrage nötig?', 'n8n-nodes-base.if', [3960, -40], {
		conditions: bedingungen([bedingung(`={{ ${Z}.ergebnis }}`, { type: 'string', operation: 'equals' }, 'luecken')]),
		options: {},
	});
	// Übersicht zur Antwort für die Freigabe-Nachricht: so kommt bei einer neuen Rückfrage nur eine Nachricht.
	const uebersicht = wf.code('Übersicht für Freigabe', [4070, -120], ['antwort', 'textHinweise', 'eingang'], `
const z = $('Zusammenführen').first().json;
const v = $('Vorgang lesen').first().json.vorgang;
const mail = $('Bei Aufruf').first().json.mail;
const config = $('Config laden').first().json.config;
const th = textHinweise.alle(mail, { antwort: true, felder: (config.vorgangstypen || {})[v.vorgangstyp] });
const art = eingang.vorgangsartName(config, v.vorgangstyp);
let html = antwort.meldungAntwort({ vorgangs_id: v.vorgangs_id, vorgangsart: art, mail, merge: z.merge, entscheidung: { weg: z.ergebnis, freigabe_ersetzen: z.freigabe_ersetzen }, ohneRueckfrageText: true, text_hinweise: th.hinweise, storno: th.storno, besonderheiten: z.besonderheiten });
if (z.manipulation_hinweis) html += '<br>⚠️ ' + eingang.esc(eingang.MANIPULATION_HINWEIS);
return [{ json: { kontext_html: html } }];
`);
	const rueckfrage = wf.aufruf('Rückfrage anfordern', [4180, -120], 'EPA-02 Rückfrage anfordern', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['art', 'string', 'rueckfrage'],
		['referenz', 'string', `={{ ${E}.referenz }}`],
		['kontext_html', 'string', '={{ $json.kontext_html }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const mAusw = wf.code('Meldung: ausgewertet', [4400, -40], ['antwort', 'eingang', 'textHinweise'], `
const z = $('Zusammenführen').first().json;
const v = $('Vorgang lesen').first().json.vorgang;
const mail = $('Bei Aufruf').first().json.mail;
// Manipulationsverdacht: Die Systemwarnung aus EPA-01 ist die einzige Nachricht.
if (z.ergebnis === 'manipulation') return [{ json: { anlass: 'antwort_manipulation', nachricht_html: '', ergebnis: 'manipulation', stumm: true } }];
const r = $('Rückfrage anfordern').isExecuted ? $('Rückfrage anfordern').first().json : null;
const config = $('Config laden').first().json.config;
const th = textHinweise.alle(mail, { antwort: true, felder: (config.vorgangstypen || {})[v.vorgangstyp] });
const art = eingang.vorgangsartName(config, v.vorgangstyp);
let html = antwort.meldungAntwort({ vorgangs_id: v.vorgangs_id, vorgangsart: art, mail, merge: z.merge, entscheidung: { weg: z.ergebnis, freigabe_ersetzen: z.freigabe_ersetzen }, rueckfrage: r,
	uebersicht: { vorgang: v, felder: config.vorgangstypen[v.vorgangstyp] || [], zeitzone: config.zeitzone }, text_hinweise: th.hinweise, storno: th.storno, besonderheiten: z.besonderheiten });
if (z.manipulation_hinweis) html += '<br>⚠️ ' + eingang.esc(eingang.MANIPULATION_HINWEIS);
// Neue Rückfrage samt Übersicht ist beim Freigeber angekommen: keine zweite Nachricht.
// Stornierung und Zusatzinformation immer melden, auch wenn eine neue Rückfrage samt Übersicht beim Freigeber liegt.
return [{ json: { anlass: 'antwort_' + z.ergebnis, nachricht_html: html, ergebnis: z.ergebnis, stumm: z.ergebnis === 'luecken' && eingang.meldungInFreigabe(r) && !th.storno && !z.besonderheiten } }];
`);
	const meldenFrage = wf.node('Meldung senden?', 'n8n-nodes-base.if', [4510, -40], {
		conditions: bedingungen([bedingung('={{ $json.stumm }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});

	// ---------------------------------------------------------------- Meldung und Ergebnis
	const informieren = wf.aufruf('Mitarbeiter informieren', [4620, 100], 'EPA SW Benachrichtigen', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['team_id', 'string', `={{ ${C}.benachrichtigung.team_id }}`],
		['channel_id', 'string', `={{ ${C}.benachrichtigung.channel_id }}`],
		['kanal', 'string', `={{ ${C}.benachrichtigung.kanal }}`],
		['chat_id', 'string', `={{ ${C}.benachrichtigung.chat_id || '' }}`],
		['telegram_workflow_id', 'string', `={{ ${C}.benachrichtigung.telegram_workflow_id || '' }}`],
		['nachricht_html', 'string', '={{ $json.nachricht_html }}'],
		['anlass', 'string', '={{ $json.anlass }}'],
	]);
	const MELDUNGEN = ['Meldung: nur zugeordnet', 'Meldung: keine Angaben', 'Meldung: Extraktion fehlgeschlagen', 'Meldung: ausgewertet'];
	const ergebnis = wf.code('Ergebnis melden', [4840, 100], [], `
const quelle = ${JSON.stringify(MELDUNGEN)}.find((n) => $(n).isExecuted);
const z = $('Zusammenführen').isExecuted ? $('Zusammenführen').first().json : {};
return [{ json: { ergebnis: $(quelle).first().json.ergebnis, vorgangs_id: $('Vorgang lesen').first().json.vorgang.vorgangs_id, benachrichtigt: $input.first().json.gesendet === true || $input.first().json.stumm === true, verdacht_manipulation: z.verdacht_manipulation === true, manipulation: z.manipulation || null } }];
`);

	wf.kette(trigger, config, vorgang, weg, anhaengen, verarbeiten);
	wf.verbinde(verarbeiten, hinweise, 0);
	wf.verbinde(verarbeiten, mNur, 1);
	wf.kette(hinweise, extrahieren, plz, zusammen, wWeg);
	wf.verbinde(wWeg, ersetzenFrage, 0);
	wf.verbinde(wWeg, fristFrage, 1);
	wf.verbinde(wWeg, statusFehl, 2);
	wf.verbinde(fristFrage, fristSpeichern, 0);
	wf.verbinde(fristFrage, keineAudit, 1);
	wf.kette(fristSpeichern, keineAudit, mKeine, informieren);
	wf.kette(statusFehl, karteFehl, mFehl, informieren);
	wf.verbinde(ersetzenFrage, ersetzenDaten, 0);
	wf.verbinde(ersetzenFrage, statusPruef, 1);
	wf.kette(ersetzenDaten, ersetzen, karteErsetzt, statusPruef, karteBeantwortet, speichern, mergeZeilen, mergeFrage);
	wf.verbinde(mergeFrage, statusZiel, 0);
	wf.verbinde(mergeFrage, mergeAudit, 1);
	wf.kette(mergeAudit, statusZiel, lueckenFrage);
	wf.verbinde(lueckenFrage, uebersicht, 0);
	wf.verbinde(lueckenFrage, mAusw, 1);
	wf.kette(uebersicht, rueckfrage, mAusw);
	wf.verbinde(meldenFrage, ergebnis, 0);
	wf.verbinde(meldenFrage, informieren, 1);
	wf.kette(mNur, informieren, ergebnis);


	// Terminanfrage vollständig: erst den Kalender prüfen, dann EINE Karte "Angaben vollständig" mit dem Kalender-Ergebnis
	// und je einem Knopf pro freier Zeit (nur mit Config "kalender"; SW Kalender prüfen mit nur_ergebnis).
	const kalFrage = wf.node('Termin im Kalender prüfen?', 'n8n-nodes-base.if', [4455, 140], {
		conditions: bedingungen([bedingung(`={{ $json.anlass === 'antwort_bereit' && $json.stumm !== true && Boolean(${C}.kalender) }}`, { type: 'boolean', operation: 'true', singleValue: true })]),
		options: { looseTypeValidation: true },
	});
	const kalPruefen = wf.aufruf('Kalender prüfen', [4455, 300], 'EPA SW Kalender prüfen', [
		['kunde_id', 'string', `={{ ${C}.kunde_id }}`],
		['vorgangs_id', 'string', `={{ ${V}.vorgangs_id }}`],
		['nur_ergebnis', 'boolean', '={{ true }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true });
	const kalAnhaengen = wf.code('Kalender an Karte anhängen', [4510, 220], [], `
const m = $('Meldung: ausgewertet').first().json;
const teil = String(($input.first().json || {}).karten_teil || '');
return [{ json: { ...m, nachricht_html: teil ? m.nachricht_html + '<br><br>' + teil : m.nachricht_html } }];
`);
	const zurueck = wf.code('Ergebnis zurückgeben', [5060, 100], [], `
return [{ json: $('Ergebnis melden').first().json }];
`);
	wf.verbinde(ergebnis, zurueck);
	wf.verbinde(mAusw, kalFrage);
	wf.verbinde(kalFrage, kalPruefen, 0);
	wf.verbinde(kalFrage, meldenFrage, 1);
	wf.kette(kalPruefen, kalAnhaengen, meldenFrage);
	return wf;
};
