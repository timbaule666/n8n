'use strict';
// Gemeinsame Testdaten für die Gewerke-Testreihen. Nur erfundene Testdaten (Domains *.example).
const c = require('../../src/config');
const v = require('../../src/vorlage');
const a = require('../../src/agent');

const spalte = (z) => z.map((x) => [x]);
const GEWERKE = ['SHK', 'Elektro', 'Dachdecker', 'Metallbau', 'Fensterbau', 'Trockenbau'];
const JETZT = '2026-12-17T09:00:00.000Z';

// Sollwerte, unabhängig vom Parser aus dem Vorlage-Text abgeschrieben.
const ALLE_PFLICHT = ['Adresse der Baustelle', 'Telefonnummer'];
const ALLE_ANGABE = ['Wunschtermin', 'Fotos'];
const SOLL = {
	SHK: { pflicht: ['Art der Arbeiten', 'Art der Anlage'], angabe: ['Gebäudeart', 'Wohnfläche'], kva: true, nachtrag: false, hinweise: 2 },
	Elektro: { pflicht: ['Art der Arbeiten', 'Gebäudeart und Baujahr'], angabe: ['Zählerschrank'], kva: false, nachtrag: false, hinweise: 1 },
	Dachdecker: { pflicht: ['Art der Arbeiten', 'Dachform und Fläche'], angabe: ['Eindeckung', 'Schaden'], kva: true, nachtrag: false, hinweise: 1 },
	Metallbau: { pflicht: ['Bauteil', 'Maße'], angabe: ['Material und Oberfläche', 'Montageort'], kva: true, nachtrag: true, hinweise: 0 },
	Fensterbau: { pflicht: ['Anzahl und Art', 'Maße'], angabe: ['Material', 'Neubau oder Austausch'], kva: true, nachtrag: false, hinweise: 0 },
	Trockenbau: { pflicht: ['Art der Arbeiten', 'Fläche'], angabe: ['Anforderungen', 'Bauablauf'], kva: true, nachtrag: true, hinweise: 0 },
};
const ANGEBOT_ALLE = ['Angebot', 'Kostenvoranschlag', 'Kostenschätzung', 'Leistungsverzeichnis', 'Richtpreis'];
const pflichtVon = (g) => [...ALLE_PFLICHT, ...SOLL[g].pflicht];
const angabeVon = (g) => [...ALLE_ANGABE, ...SOLL[g].angabe];
const angebotWoerter = (g) => [...ANGEBOT_ALLE, ...(SOLL[g].kva ? ['KVA'] : []), ...(SOLL[g].nachtrag ? ['Nachtrag'] : [])];

const kid = (g) => `test-${g.toLowerCase()}`;
const kunde = (g, extra = {}) => ({ kunde_id: kid(g), firmenname: `Test ${g} GmbH`, gewerk: g, postfach: `angebote@${kid(g)}.example`, ...extra });
const laden = (kunden, regelnZusatz = []) => c.laden(spalte([...v.REGELN, ...regelnZusatz]), spalte(kunden.flatMap((k) => v.kundeZeilen(k))));
function cfgFuer(g, extra = {}) {
	const k = kunde(g, extra);
	return a.kundeLaden(laden([k]), k.kunde_id).cfg;
}
const CFG = Object.fromEntries(GEWERKE.map((g) => [g, cfgFuer(g)]));

/** Alle Teilmengen einer Liste (Reihenfolge stabil). */
function teilmengen(l) {
	const r = [];
	for (let m = 0; m < 1 << l.length; m++) r.push(l.filter((_, i) => m & (1 << i)));
	return r;
}
const von = (adresse, name = '') => ({ emailAddress: { address: adresse, name } });

module.exports = { c, v, a, spalte, GEWERKE, JETZT, SOLL, ALLE_PFLICHT, ALLE_ANGABE, ANGEBOT_ALLE, pflichtVon, angabeVon, angebotWoerter, kid, kunde, laden, cfgFuer, CFG, teilmengen, von };
