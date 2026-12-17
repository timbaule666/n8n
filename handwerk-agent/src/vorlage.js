'use strict';
// Handwerk-Agent: Startinhalt für das Google Sheet (Blätter "Regeln" und "Kunden").
// Die Regeln sind Vorschläge und werden im Sheet gepflegt (dort ergänzen/ändern, nicht hier).

const REGELN = [
	'// Regeln für den Handwerk-Agenten (Anfragen vorbereiten, Angebote nachfassen). Neue Regel = neue Zeile im passenden Abschnitt.',
	'// Aufbau: "Art: Inhalt". Arten: Anfrage erkennen, Angebot erkennen, Pflichtangabe, Angabe, Hinweis, Nachfass-Satz, Ignorieren.',
	'// Pflichtangabe/Angabe: "Name | Rückfrage an den Kunden". Fehlt eine Pflichtangabe, stellt der Antwort-Entwurf die Rückfrage.',
	'// Neues Gewerk = neue Überschrift mit # (z. B. # Maler). Zeilen mit // sind Kommentare.',
	'',
	'# Alle Gewerke',
	'Anfrage erkennen: Bitte um ein Angebot',
	'Anfrage erkennen: Kostenvoranschlag',
	'Anfrage erkennen: Was würde das kosten',
	'Anfrage erkennen: Anfrage',
	'Angebot erkennen: Angebot',
	'Angebot erkennen: Kostenvoranschlag',
	'Angebot erkennen: Kostenschätzung',
	'Angebot erkennen: Leistungsverzeichnis',
	'Angebot erkennen: Richtpreis',
	'Pflichtangabe: Adresse der Baustelle | An welcher Adresse sollen die Arbeiten ausgeführt werden?',
	'Pflichtangabe: Telefonnummer | Unter welcher Telefonnummer können wir Sie für Rückfragen erreichen?',
	'Angabe: Wunschtermin | Bis wann sollen die Arbeiten erledigt sein?',
	'Angabe: Fotos | Können Sie uns ein paar Fotos der Situation vor Ort schicken?',
	'Hinweis: Kurz, freundlich und konkret antworten; keine Preise und keine festen Termine zusagen.',
	'Hinweis: Höchstens drei Rückfragen auf einmal stellen, die wichtigsten zuerst.',
	'Ignorieren: Newsletter',
	'Ignorieren: Abmelden',
	'',
	'# SHK',
	'Angebot erkennen: KVA',
	'Pflichtangabe: Art der Arbeiten | Um welche Arbeiten geht es genau (z. B. Heizungstausch, Badsanierung, Wartung, Reparatur)?',
	'Pflichtangabe: Art der Anlage | Welche Anlage ist aktuell verbaut (z. B. Gas, Öl, Wärmepumpe) und wie alt ist sie ungefähr?',
	'Angabe: Gebäudeart | Handelt es sich um ein Einfamilienhaus, Mehrfamilienhaus oder Gewerbe?',
	'Angabe: Wohnfläche | Wie groß ist die beheizte Wohnfläche ungefähr?',
	'Hinweis: Bei Heizungstausch auf mögliche Fördermittel hinweisen, ohne Beträge zu nennen.',
	'Hinweis: Bei Wasserschaden oder Heizungsausfall zuerst nach der Dringlichkeit fragen.',
	'Nachfass-Satz: Gerne beraten wir Sie auch zu möglichen Fördermitteln.',
	'',
	'# Elektro',
	'// Kein "KVA" als Angebotswort: steht hier für Kilovoltampere.',
	'Pflichtangabe: Art der Arbeiten | Um welche Arbeiten geht es genau (z. B. Neuinstallation, Zählerschrank, Wallbox, Photovoltaik, Störung)?',
	'Pflichtangabe: Gebäudeart und Baujahr | Um welches Gebäude handelt es sich und aus welchem Jahr ist die Elektroinstallation ungefähr?',
	'Angabe: Zählerschrank | Können Sie uns ein Foto vom Zählerschrank schicken?',
	'Hinweis: Bei Störungen oder Brandgeruch auf Sicherheit hinweisen und die Dringlichkeit erfragen.',
	'Nachfass-Satz: Gerne klären wir offene Fragen zur Ausführung und stimmen einen Termin mit Ihnen ab.',
	'',
	'# Dachdecker',
	'Angebot erkennen: KVA',
	'Pflichtangabe: Art der Arbeiten | Geht es um eine Reparatur, eine Sanierung oder ein neues Dach?',
	'Pflichtangabe: Dachform und Fläche | Welche Dachform hat das Gebäude und wie groß ist die Dachfläche ungefähr?',
	'Angabe: Eindeckung | Womit ist das Dach aktuell gedeckt (z. B. Ziegel, Schiefer, Bitumen)?',
	'Angabe: Schaden | Gibt es einen akuten Schaden, z. B. dringt Wasser ein?',
	'Hinweis: Bei eindringendem Wasser die Dringlichkeit zuerst klären.',
	'Nachfass-Satz: Da wir unsere Termine frühzeitig planen, reservieren wir Ihnen gerne einen Ausführungstermin.',
	'',
	'# Metallbau',
	'Angebot erkennen: KVA',
	'Angebot erkennen: Nachtrag',
	'Pflichtangabe: Bauteil | Um welches Bauteil geht es (z. B. Geländer, Treppe, Tor, Vordach, Zaun)?',
	'Pflichtangabe: Maße | Welche Maße hat das Bauteil ungefähr (Länge, Höhe bzw. Breite)?',
	'Angabe: Material und Oberfläche | Welches Material und welche Oberfläche wünschen Sie (z. B. Stahl verzinkt, pulverbeschichtet, Edelstahl)?',
	'Angabe: Montageort | Wird innen oder außen montiert?',
	'Nachfass-Satz: Bei Fragen zu Ausführung, Material oder Oberfläche melden Sie sich gerne bei uns.',
	'',
	'# Fensterbau',
	'Angebot erkennen: KVA',
	'Pflichtangabe: Anzahl und Art | Wie viele Fenster bzw. Türen sollen es sein und welcher Art (z. B. Fenster, Haustür, Schiebetür)?',
	'Pflichtangabe: Maße | Welche Maße haben die Öffnungen ungefähr (Breite x Höhe)?',
	'Angabe: Material | Welches Material wünschen Sie (Kunststoff, Holz, Aluminium)?',
	'Angabe: Neubau oder Austausch | Handelt es sich um einen Neubau oder um den Austausch bestehender Fenster?',
	'Nachfass-Satz: Gerne klären wir offene Fragen zu Maßen, Ausführung oder Lieferzeit.',
	'',
	'# Trockenbau',
	'Angebot erkennen: KVA',
	'Angebot erkennen: Nachtrag',
	'Pflichtangabe: Art der Arbeiten | Um welche Arbeiten geht es (z. B. Wände, Decken, Dachausbau, Vorsatzschalen)?',
	'Pflichtangabe: Fläche | Wie groß ist die Fläche ungefähr in Quadratmetern?',
	'Angabe: Anforderungen | Gibt es besondere Anforderungen an Schallschutz, Brandschutz oder Feuchträume?',
	'Angabe: Bauablauf | Wann sind die Vorgewerke fertig bzw. wann kann begonnen werden?',
	'Nachfass-Satz: Gerne stimmen wir den Ausführungstermin mit Ihrem Bauablauf ab.',
];

const KUNDEN = [
	'// Je Kunde ein Abschnitt "# Kunde: <kürzel>". Darunter Einstellungen und eigene Regeln (gleiche Arten wie im Blatt Regeln).',
	'// Pflicht: Firmenname, Gewerk, Postfach. Alles andere hat Vorgaben. Aktiv: nein = die Kopie des Kunden beendet sich sofort.',
	'// Fristart: Werktage oder Kalendertage. Arbeitstage: 1 = Mo … 7 = So, z. B. 1-5. Freie Tage: z. B. 12-24, 12-31 oder 2027-05-07.',
	'',
];

function janein(w) {
	if (w === undefined || w === true) return 'ja';
	return w === false ? 'nein' : w;
}

/** Kunden-Abschnitt als Zeilen (für einen neuen Kunden oder den Testkunden). */
function kundeZeilen(k) {
	const z = [`# Kunde: ${k.kunde_id}`];
	const felder = [
		['Firmenname', k.firmenname], ['Gewerk', k.gewerk], ['Aktiv', janein(k.aktiv)], ['Workflow-ID', k.workflow_id],
		['Postfach', k.postfach], ['Teams Team-ID', k.teams_team_id], ['Teams Kanal-ID', k.teams_kanal_id], ['Telegram Chat-ID', k.telegram_chat_id],
		['Nachfassen nach Tagen', k.nachfassen_tage ?? 3], ['Anzahl Nachfass-Entwürfe', k.nachfassen_anzahl ?? 1], ['Fristart', k.frist_art || 'Werktage'],
		['Bundesland', k.bundesland || ''], ['Freie Tage', k.freie_tage || ''], ['Arbeitstage', k.arbeitstage || '1-5'], ['Arbeitszeit von', k.arbeitszeit_von || '07:00'],
		['Arbeitszeit bis', k.arbeitszeit_bis || '17:00'], ['Anrede', k.anrede || 'Sie'], ['Sprache', k.sprache || 'de'], ['Signatur', k.signatur || 'Mit freundlichen Grüßen'],
	];
	// Leere optionale Felder (Workflow-ID, Teams, Telegram) weglassen.
	for (const [n, w] of felder) if (!(w === undefined || w === null || w === '') || ['Bundesland', 'Freie Tage'].includes(n)) z.push(`${n}: ${String(w ?? '').replace(/\n/g, '\\n')}`);
	for (const r of k.eigene_regeln || []) z.push(r);
	z.push('');
	return z;
}

module.exports = { REGELN, KUNDEN, kundeZeilen };
