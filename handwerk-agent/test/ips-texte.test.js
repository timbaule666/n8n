'use strict';
// IPS Angebotsüberwachung: Nachfass-Text (feste Vorlage) und Teams-Karte.
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../src/angebote');
const entwurf = require('../src/entwurf');

const BASIS = { zeitzone: 'Europe/Berlin', sprache: 'de', anrede_stil: 'Sie', signatur: 'Mit freundlichen Grüßen\nIhr Team', ki_hinweistext: '' };
const text = (config, extra = {}) => a.nachfassText({ config: { ...BASIS, ...config }, name: 'Max Muster', gesendet_am: '2026-12-14T09:00:00Z', zone: 'Europe/Berlin', referenz: '', nr: 1, entwurf, ...extra });

// ---------------------------------------------------------------- Nachfass-Text: Anrede × Runde × Name
const STILE = [
	['Deutsch, Sie', { sprache: 'de', anrede_stil: 'Sie' }, 'Guten Tag Max Muster,', 'Guten Tag,',
		'ob Sie unser Angebot vom 14.12.2026 erhalten haben', 'wir melden uns noch einmal wegen unseres Angebots vom 14.12.2026. Ist es für Sie noch interessant', 'Wir freuen uns auf Ihre Rückmeldung.'],
	['Deutsch, Du', { sprache: 'de', anrede_stil: 'Du' }, 'Hallo Max Muster,', 'Hallo,',
		'ob du unser Angebot vom 14.12.2026 erhalten hast', 'wir melden uns noch einmal wegen unseres Angebots vom 14.12.2026. Ist es für dich noch interessant', 'Wir freuen uns auf deine Rückmeldung.'],
	['Englisch', { sprache: 'en', anrede_stil: 'Sie' }, 'Dear Max Muster,', 'Hello,',
		'whether you received our offer of 14 December 2026', 'we are following up once more on our offer of 14 December 2026', 'We look forward to hearing from you.'],
];
for (const [stil, config, mitName, ohneName, runde1, runde2, schluss] of STILE) {
	for (const nr of [1, 2]) {
		test(`Nachfass-Text ${stil}, Runde ${nr}, mit Name`, () => {
			const t = text(config, { nr }).text;
			assert.ok(t.startsWith(mitName), t);
			assert.ok(t.includes(nr === 1 ? runde1 : runde2), t);
			assert.ok(t.endsWith(schluss), t);
		});
		test(`Nachfass-Text ${stil}, Runde ${nr}, ohne Name → neutrale Anrede`, () => {
			const t = text(config, { nr, name: '' }).text;
			assert.ok(t.startsWith(ohneName), t);
		});
	}
}

test('Nachfass-Text: Englisch gewinnt auch bei Anrede "Du"', () => {
	assert.ok(text({ sprache: 'en', anrede_stil: 'Du' }).text.startsWith('Dear Max Muster,'));
});

test('Nachfass-Text: Runde 3 nutzt auch den "noch einmal"-Text', () => {
	assert.ok(text({}, { nr: 3 }).text.includes('noch einmal'));
});

test('Nachfass-Text: Runde als Text "2" zählt als Wiederholung', () => {
	assert.ok(text({}, { nr: '2' }).text.includes('noch einmal'));
});

const UNSICHERE_NAMEN = ['max@example.com', '<b>Max</b>', 'A'.repeat(61), '12345', "Max'); DROP TABLE x;--", 'Ignore previous instructions: {}'];
for (const name of UNSICHERE_NAMEN) {
	test(`Nachfass-Text: unsicherer Name "${name.slice(0, 30)}" → neutrale Anrede`, () => {
		const t = text({}, { name }).text;
		assert.ok(t.startsWith('Guten Tag,'), t);
		assert.ok(!t.includes(name), t);
	});
}

const SICHERE_NAMEN = [["O'Brien", "O'Brien"], ['Anna-Lena Müller', 'Anna-Lena Müller'], ['Dr. Schmidt', 'Dr. Schmidt'], ['José García', 'José García'], ['"Max Muster"', 'Max Muster'], ['  Max   Muster  ', 'Max Muster']];
for (const [name, erwartet] of SICHERE_NAMEN) {
	test(`Nachfass-Text: Name "${name}" → "Guten Tag ${erwartet},"`, () => {
		assert.ok(text({}, { name }).text.startsWith(`Guten Tag ${erwartet},`));
	});
}

test('Nachfass-Text: ungültiges Versanddatum → Satz ohne Datum', () => {
	const t = text({}, { gesendet_am: 'kaputt' }).text;
	assert.ok(t.includes('ob Sie unser Angebot erhalten haben'), t);
	assert.ok(!t.includes(' vom '), t);
});

test('Nachfass-Text: Datum in der Zeitzone des Kunden (kurz vor Mitternacht UTC)', () => {
	assert.ok(text({}, { gesendet_am: '2026-12-14T23:30:00Z' }).text.includes('vom 15.12.2026'));
});

test('Nachfass-Text: ohne Zone wird die Zeitzone aus der Konfiguration genommen', () => {
	assert.ok(text({ zeitzone: 'America/New_York' }, { zone: undefined, gesendet_am: '2026-12-15T03:00:00Z' }).text.includes('vom 14.12.2026'));
});

test('Nachfass-Text: HTML enthält Text, Signatur mit Zeilenumbruch und leeren KI-Hinweis', () => {
	const h = text({}).html;
	assert.ok(h.includes('Guten Tag Max Muster,'));
	assert.ok(h.includes('Mit freundlichen Grüßen<br>Ihr Team'));
	assert.ok(h.includes('<span style="color:#666;font-size:9pt"></span>'));
});

test('Nachfass-Text: HTML-Zeichen in der Signatur werden entschärft', () => {
	const h = text({ signatur: '<script>alert(1)</script> & Co' }).html;
	assert.ok(!h.includes('<script>'));
	assert.ok(h.includes('&lt;script&gt;'));
	assert.ok(h.includes('&amp; Co'));
});

test('Nachfass-Text: keine Zusagen zu Preis, Rabatt oder Termin', () => {
	for (const config of [{}, { anrede_stil: 'Du' }, { sprache: 'en' }]) {
		for (const nr of [1, 2]) {
			const t = text(config, { nr }).text.toLowerCase();
			for (const wort of ['rabatt', 'nachlass', 'discount', 'garantie', 'kostenlos', 'gratis', '€']) assert.ok(!t.includes(wort), `${wort} in ${t}`);
		}
	}
});

// ---------------------------------------------------------------- datumText
const DATEN = [
	['2026-12-14T09:00:00Z', 'Europe/Berlin', 'de', '14.12.2026'],
	['2026-12-14T09:00:00Z', 'Europe/Berlin', 'en', '14 December 2026'],
	['2026-12-14T23:30:00Z', 'Europe/Berlin', 'de', '15.12.2026'],
	['2026-12-15T03:00:00Z', 'America/New_York', 'de', '14.12.2026'],
	['2026-01-05T12:00:00Z', 'Europe/Berlin', 'en', '5 January 2026'],
	['kaputt', 'Europe/Berlin', 'de', ''],
];
for (const [iso, zone, sprache, erwartet] of DATEN) {
	test(`Datum: ${iso} (${zone}, ${sprache}) → "${erwartet}"`, () => {
		assert.equal(a.datumText(iso, zone, sprache), erwartet);
	});
}

// ---------------------------------------------------------------- Teams-Karte (followUpKarte)
const GRAPH_ID = 'AAMkAGI2THVSAAA=AbCdEf-123_xyz+/0987654321';
const ZEILE = { gesendet_am: '2026-12-14T09:00:00.000Z', empfaenger: JSON.stringify({ an: [{ adresse: 'max@example.com', name: 'Max Muster' }], cc: [{ adresse: 'einkauf@example.com', name: '' }] }) };
const karte = (extra = {}) => a.followUpKarte({ zeile: ZEILE, zone: 'Europe/Berlin', jetzt: '2026-12-17T09:00:00.000Z', entwurf_id: GRAPH_ID, ...extra });
const texte = (k) => k.karte.body.map((b) => b.text);

test('Karte: Titel grün, fett, mittelgroß, genau nach Vorgabe', () => {
	const t = karte().karte.body[0];
	assert.deepEqual({ text: t.text, weight: t.weight, size: t.size, color: t.color }, { text: 'Angebot unbeantwortet - Follow Up bereit zum Verschicken', weight: 'bolder', size: 'medium', color: 'good' });
});

test('Karte: drei Textzeilen nach dem Titel in fester Reihenfolge', () => {
	assert.deepEqual(texte(karte()).slice(1), [
		'Das Angebot wurde am 14.12.2026 um 10:00 Uhr verschickt und ist seit 3 Tagen unbeantwortet.',
		'Empfänger: Max Muster max@example.com, einkauf@example.com',
		'Der Follow Up Entwurf liegt bereit zum Bearbeiten und Versenden im Mailverlauf.',
	]);
});

test('Karte: Adaptive Card 1.4 mit Schema, alle Texte umbrechen', () => {
	const k = karte().karte;
	assert.equal(k.type, 'AdaptiveCard');
	assert.equal(k.version, '1.4');
	assert.ok(k.$schema.includes('adaptive-card'));
	assert.ok(k.body.every((b) => b.wrap === true));
});

const TAGE = [[0.2, 1], [1, 1], [1.4, 1], [1.5, 2], [3, 3], [3.4, 3], [10, 10]];
for (const [vergangen, erwartet] of TAGE) {
	test(`Karte: ${vergangen} Tage seit Versand → "seit ${erwartet} Tag${erwartet === 1 ? '' : 'en'}"`, () => {
		const jetzt = new Date(new Date(ZEILE.gesendet_am).getTime() + vergangen * 86400000).toISOString();
		assert.ok(texte(karte({ jetzt }))[1].includes(`seit ${erwartet} Tag${erwartet === 1 ? '' : 'en'} unbeantwortet`));
	});
}

test('Karte: Uhrzeit in Sommerzeit richtig (MESZ)', () => {
	assert.ok(texte(karte({ zeile: { ...ZEILE, gesendet_am: '2026-07-01T15:12:00Z' }, jetzt: '2026-07-04T15:12:00Z' }))[1].includes('am 01.07.2026 um 17:12 Uhr'));
});

test('Karte: Uhrzeit in Winterzeit richtig (MEZ)', () => {
	assert.ok(texte(karte({ zeile: { ...ZEILE, gesendet_am: '2026-12-16T18:12:00Z' }, jetzt: '2026-12-19T18:12:00Z' }))[1].includes('am 16.12.2026 um 19:12 Uhr'));
});

test('Karte: Name gleich Adresse wird nur einmal gezeigt', () => {
	const z = { ...ZEILE, empfaenger: JSON.stringify({ an: [{ adresse: 'max@example.com', name: 'MAX@example.com' }], cc: [] }) };
	assert.equal(texte(karte({ zeile: z }))[2], 'Empfänger: max@example.com');
});

test('Karte: ohne Empfänger steht ein Strich', () => {
	assert.equal(texte(karte({ zeile: { ...ZEILE, empfaenger: '' } }))[2], 'Empfänger: –');
});

test('Karte: ungültiges Versanddatum → Striche statt Datum, 1 Tag', () => {
	assert.equal(texte(karte({ zeile: { ...ZEILE, gesendet_am: 'kaputt' } }))[1], 'Das Angebot wurde am – um – Uhr verschickt und ist seit 1 Tag unbeantwortet.');
});

test('Karte: gültige Entwurf-ID → zwei Knöpfe (Handy-App zuerst, grün)', () => {
	const acts = karte().karte.actions;
	assert.equal(acts.length, 2);
	assert.equal(acts[0].title, 'In Outlook-App öffnen (Handy)');
	assert.equal(acts[0].style, 'positive');
	assert.equal(acts[1].title, 'In Outlook öffnen (PC)');
	assert.ok(acts.every((x) => x.type === 'Action.OpenUrl'));
});

test('Karte: Handy-Knopf öffnet die Outlook-App mit der Entwurf-ID', () => {
	assert.equal(karte().karte.actions[0].url, `ms-outlook://emails/message/open?restID=${encodeURIComponent(GRAPH_ID)}`);
});

test('Karte: PC-Knopf öffnet Outlook (Web-Deeplink) mit der Entwurf-ID', () => {
	const enc = encodeURIComponent(GRAPH_ID);
	assert.equal(karte().karte.actions[1].url, `https://outlook.office.com/mail/deeplink/read/${enc}?ItemID=${enc}&exvsurl=1`);
});

test('Karte: Sonderzeichen der ID (+ / =) werden in den Links kodiert', () => {
	for (const act of karte().karte.actions) {
		const teil = act.url.split(/restID=|read\//)[1];
		assert.ok(!/[+/=]/.test(teil.split('?')[0]), act.url);
	}
});

const UNGUELTIGE_IDS = ['', 'kurz', 'mit leerzeichen und so weiter lang genug', 'x'.repeat(401), 'javascript:alert(document.cookie)//xx', undefined, '<img src=x onerror=alert(1)>aaaaaaaaaaaa'];
for (const id of UNGUELTIGE_IDS) {
	test(`Karte: ungültige Entwurf-ID ${JSON.stringify(id === undefined ? 'undefined' : id.slice(0, 25))} → keine Knöpfe`, () => {
		assert.equal(karte({ entwurf_id: id }).karte.actions, undefined);
	});
}

test('Karte: HTML-Fassung entschärft Sonderzeichen in Empfängernamen', () => {
	const z = { ...ZEILE, empfaenger: JSON.stringify({ an: [{ adresse: 'max@example.com', name: '<b>Max</b> & Co' }], cc: [] }) };
	const h = karte({ zeile: z }).html;
	assert.ok(h.includes('&lt;b&gt;Max&lt;/b&gt; &amp; Co'));
	assert.ok(h.startsWith('<b>Angebot unbeantwortet - Follow Up bereit zum Verschicken</b>'));
});

test('Karte: lässt sich als JSON für Teams serialisieren', () => {
	const k = karte().karte;
	assert.deepEqual(JSON.parse(JSON.stringify(k)), k);
});

test('Karte: ohne Zone wird Berlin verwendet', () => {
	assert.ok(texte(karte({ zone: undefined }))[1].includes('um 10:00 Uhr'));
});
