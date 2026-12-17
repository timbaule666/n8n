'use strict';
// Testreihe: Rückfrage- oder Antwort-Entwurf für alle sechs Gewerke.
// Kombiniert: welche Pflichtangaben vorliegen (alle Teilmengen) × welche weiteren Angaben vorliegen (Teilmengen der
// ersten zwei) × Anrede/Sprache × Name bekannt oder nicht. Nur erfundene Testdaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers/hw');

const SPRACHEN = [
	{ key: 'Sie/de', extra: {} },
	{ key: 'Du/de', extra: { anrede: 'Du' } },
	{ key: 'Sie/en', extra: { sprache: 'en' } },
	{ key: 'Du/en', extra: { anrede: 'Du', sprache: 'en' } },
];
const NAMEN = ['', 'Erika Mustermann'];

for (const g of h.GEWERKE) {
	const pflicht = h.pflichtVon(g);
	const angabe = h.angabeVon(g);
	const optTeil = angabe.slice(0, 2);
	for (const sp of SPRACHEN) {
		const cfg = h.cfgFuer(g, sp.extra);
		const frage = Object.fromEntries([...cfg.regeln.pflichtangabe, ...cfg.regeln.angabe].map((x) => [x.name, x.frage]));
		for (const da of h.teilmengen(pflicht)) {
			for (const opt of h.teilmengen(optTeil)) {
				for (const name of NAMEN) {
					const titel = `${g} ${sp.key}: Pflicht [${da.join(', ') || '–'}], Angaben [${opt.join(', ') || '–'}], Name ${name ? 'ja' : 'nein'}`;
					test(titel, () => {
						const angaben = Object.fromEntries([...da, ...opt].map((n) => [n, `Wert für ${n}`]));
						const e = h.a.entwurf({ cfg, ki: { angaben, name, einleitung: '' }, absender_name: '' });
						const fehltP = pflicht.filter((n) => !da.includes(n));
						const fehltO = angabe.filter((n) => !opt.includes(n));
						const en = sp.extra.sprache === 'en';
						const du = sp.extra.anrede === 'Du';
						assert.equal(e.art, fehltP.length ? 'rueckfrage' : 'antwort');
						assert.deepEqual(e.fehlende_pflicht, fehltP);
						assert.deepEqual(e.fehlende_optional, fehltO);
						const sollFragen = fehltP.length ? [...fehltP, ...fehltO].slice(0, 3).map((n) => frage[n]) : [];
						assert.deepEqual(e.fragen, sollFragen);
						const gruss = en ? (name ? `Dear ${name},` : 'Hello,') : du ? (name ? 'Hallo Erika,' : 'Hallo,') : (name ? `Guten Tag ${name},` : 'Guten Tag,');
						assert.equal(e.text.split('\n')[0], gruss);
						for (const f of sollFragen) assert.ok(e.text.includes(`- ${f}`), f);
						if (!fehltP.length) assert.ok(!/\n- /.test(e.text), 'Antwort ohne Fragen');
						assert.ok(e.html.startsWith('<div') && e.html.endsWith('</div>'));
						assert.ok(e.html.includes('Mit freundlichen Grüßen'));
						assert.ok(!/@/.test(e.text));
					});
				}
			}
		}
	}
}
