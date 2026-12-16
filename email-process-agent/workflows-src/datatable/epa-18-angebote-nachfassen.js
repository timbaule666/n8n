'use strict';
const { Workflow, bedingung, bedingungen } = require('../../tools/lib/n8n');

module.exports = function () {
	const wf = new Workflow('EPA-18 Angebote nachfassen');

	wf.notiz('Notiz Zweck', [-120, -420], [
		'## EPA-18 Angebote nachfassen',
		'**Zweck:** Eigener Ablauf, unabhängig von den Vorgängen und vom normalen Nachfassen (EPA-04). Findet gemerkte Angebote (epa_angebote, Status offen), deren Nachfass-Termin erreicht ist, und übergibt jedes einzeln an „EPA SW Angebot nachfassen“ (Antwort prüfen, Nachfass-Entwurf, Meldung in „2 Rückfragen“).',
		'**Trigger:** Jeden Tag stündlich (auch am Wochenende, damit „spätestens nach X Tagen“ eingehalten wird). Der Nachfass-Termin liegt immer in der Tageszeit von geschaeftszeiten des Kunden (src/angebote.js faelligAm). Manuell mit Eingabe jetzt (Test).',
		'**Aufräumen:** Abgeschlossene Einträge werden nach der Aufbewahrungsfrist des Kunden gelöscht (loeschen_ab).',
		'**Höchstens 50 Angebote je Lauf;** der Rest kommt im nächsten Lauf.',
	].join('\n'), { breite: 760, hoehe: 280 });

	const zeitplan = wf.node('Täglich stündlich', 'n8n-nodes-base.scheduleTrigger', [0, -100], {
		rule: { interval: [{ field: 'cronExpression', expression: '25 5-18 * * *' }] },
	});
	const manuell = wf.trigger('Bei Aufruf (Test/manuell)', [0, 100], [['jetzt', 'string']]);
	const vorbereiten = wf.code('Lauf vorbereiten', [220, 0], ['fehlerklassen'], `
const e = $input.first().json || {};
let jetzt = new Date().toISOString();
if (typeof e.jetzt === 'string' && e.jetzt.trim()) {
	if (!Number.isFinite(new Date(e.jetzt).getTime())) throw fehlerklassen.epaFehler('UNGUELTIGES_FORMAT', null, 'Eingabe "jetzt" ist kein gültiger Zeitpunkt');
	jetzt = new Date(e.jetzt).toISOString();
}
return [{ json: { jetzt } }];
`);
	const faellig = wf.tabelle('Fällige Angebote lesen', [440, 0], 'get', 'epa_angebote', {
		bedingungen: [['status', 'eq', 'offen'], ['faellig_am', 'lte', '={{ $json.jetzt }}']],
		alle: true,
	}, { alwaysOutputData: true, executeOnce: true });
	const aufteilen = wf.code('Aufteilen', [660, 0], [], `
const jetzt = $('Lauf vorbereiten').first().json.jetzt;
const zeilen = $input.all().map((i) => i.json).filter((z) => z && z.id !== undefined && z.angebot_id)
	.sort((a, b) => String(a.faellig_am).localeCompare(String(b.faellig_am))).slice(0, 50);
return zeilen.length ? zeilen.map((z) => ({ json: { vorhanden: true, angebot_id: z.angebot_id, jetzt } })) : [{ json: { vorhanden: false, jetzt } }];
`);
	const da = wf.node('Angebote fällig?', 'n8n-nodes-base.if', [880, 0], {
		conditions: bedingungen([bedingung('={{ $json.vorhanden }}', { type: 'boolean', operation: 'true', singleValue: true })]),
		options: {},
	});
	const nachfassen = wf.aufruf('Angebot nachfassen', [1100, -100], 'EPA SW Angebot nachfassen', [
		['angebot_id', 'string', '={{ $json.angebot_id }}'],
		['jetzt', 'string', '={{ $json.jetzt }}'],
	], { onError: 'continueRegularOutput', alwaysOutputData: true }, 'each');
	const loeschen = wf.tabelle('Alte Einträge löschen', [1320, 0], 'deleteRows', 'epa_angebote', {
		bedingungen: [['loeschen_ab', 'lt', "={{ $('Lauf vorbereiten').first().json.jetzt }}"]],
	}, { alwaysOutputData: true, executeOnce: true, onError: 'continueRegularOutput' });
	const ergebnis = wf.code('Ergebnis', [1540, 0], [], `
const r = $('Angebot nachfassen').isExecuted ? $('Angebot nachfassen').all().map((i) => i.json || {}) : [];
const zaehlen = (w) => r.filter((x) => x.weg === w).length;
return [{ json: { faellig: r.length, nachgefasst: zaehlen('nachfassen'), abgeschlossen: zaehlen('abschliessen'), warten: zaehlen('warten'), fehler: r.filter((x) => x.error).length } }];
`, { executeOnce: true });

	wf.kette(zeitplan, vorbereiten);
	wf.kette(manuell, vorbereiten);
	wf.kette(vorbereiten, faellig, aufteilen, da);
	wf.verbinde(da, nachfassen, 0);
	wf.verbinde(da, loeschen, 1);
	wf.kette(nachfassen, loeschen, ergebnis);
	return wf;
};
