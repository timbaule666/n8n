'use strict';
// IPS Angebotsüberwachung: das Angebot verstehen und berichten.
// - Betrag und "gültig bis" aus dem neuen Teil der Angebots-Mail lesen (feste Regeln, ohne KI)
// - Frist: in Werktagen (Feiertage je Bundesland, freie Tage) oder Kalendertagen; vor Ablauf der Gültigkeit
//   nachfassen; große Angebote früher (Einstellung grosse_angebote)
// - Satz zur Gültigkeit für den Nachfass-Entwurf, Zusatzzeilen für die Teams-Karte
// - Wochenbericht (Adaptive Card) aus den Zeilen der Tabelle ips_angebote
// Gespeichert werden nur Betrag und Datum, kein Mailtext.

const TAG_MS = 86400000;

function text(s) {
	return String(s ?? '');
}

function luxon() {
	// eslint-disable-next-line no-undef
	if (typeof DateTime !== 'undefined' && DateTime && typeof DateTime.fromISO === 'function') return DateTime;
	return require('luxon').DateTime;
}

function klartext(s) {
	return text(s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&euro;/gi, '€').replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------- Betrag
/** "1.200,50" / "1.200,-" / "1200" / "1,200.50" → Zahl (oder null). */
function zahlLesen(roh) {
	let s = text(roh).replace(/['\s]/g, '').replace(/[,.][-–]{1,2}$/, '');
	if (!/^\d[\d.,]*$/.test(s)) return null;
	const punkt = s.lastIndexOf('.');
	const komma = s.lastIndexOf(',');
	if (punkt >= 0 && komma >= 0) {
		const dezimal = punkt > komma ? '.' : ',';
		const tausend = dezimal === '.' ? ',' : '.';
		s = s.split(tausend).join('').replace(dezimal, '.');
	} else if (komma >= 0) {
		s = /,\d{1,2}$/.test(s) && s.split(',').length === 2 ? s.replace(',', '.') : s.split(',').join('');
	} else if (punkt >= 0) {
		s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.split('.').join('') : s;
	}
	const n = Number(s);
	return Number.isFinite(n) && n > 0 && n < 100000000 ? Math.round(n * 100) / 100 : null;
}

const ZAHL = "\\d[\\d.,']*(?:[,.][-–]{1,2})?";
const KEINE_PALETTE = '(?![\\s-]*pal)';
const BETRAG_RE = new RegExp(`(?:(?:€|\\beur\\b|\\beuro\\b)\\s?(${ZAHL}))|(?:(${ZAHL})\\s?(?:€|eur\\b${KEINE_PALETTE}|euro\\b${KEINE_PALETTE}))`, 'gi');
const SUMMEN_WORT = /(gesamt|summe|total|endbetrag|endpreis|angebotspreis|pauschal|gesamtpreis|gesamtbetrag|insgesamt)/i;

/** Angebotsbetrag in Euro: bevorzugt eine Zahl hinter "Gesamt/Summe/Total …", sonst der größte Betrag. */
function betragLesen({ betreff, inhalt }) {
	const t = `${klartext(betreff)} \n ${klartext(inhalt)}`;
	const alle = [];
	BETRAG_RE.lastIndex = 0;
	let m;
	while ((m = BETRAG_RE.exec(t)) !== null) {
		const n = zahlLesen(m[1] || m[2]);
		if (n === null) continue;
		const davor = t.slice(Math.max(0, m.index - 40), m.index);
		alle.push({ n, summe: SUMMEN_WORT.test(davor) });
	}
	if (!alle.length) return null;
	const summen = alle.filter((x) => x.summe);
	return Math.max(...(summen.length ? summen : alle).map((x) => x.n));
}

// ---------------------------------------------------------------- Gültigkeit
const MONATE = {
	januar: 1, jan: 1, january: 1, februar: 2, feb: 2, february: 2, märz: 3, maerz: 3, mär: 3, mrz: 3, march: 3, mar: 3, april: 4, apr: 4,
	mai: 5, may: 5, juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9,
	oktober: 10, okt: 10, october: 10, oct: 10, november: 11, nov: 11, dezember: 12, dez: 12, december: 12, dec: 12,
};
const MONATSNAME = Object.keys(MONATE).sort((a, b) => b.length - a.length).join('|');
const STICHWORT = '(?:gültig|gueltig|gültigkeit|gilt|bindefrist|bindungsfrist|angebotsfrist|valid|validity|expires?)';
const LUECKE = '([^\\d\\n]{0,30}?)';
const RE_DATUM = new RegExp(`${STICHWORT}${LUECKE}(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?:\\s?(\\d{4}|\\d{2})(?!\\d))?`, 'i');
const RE_MONAT = new RegExp(`${STICHWORT}${LUECKE}(\\d{1,2})\\.?\\s+(${MONATSNAME})\\.?(?:\\s+(\\d{4}))?`, 'i');
const RE_MONAT_EN = new RegExp(`${STICHWORT}${LUECKE}(${MONATSNAME})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?(?:\\s+(\\d{4}))?`, 'i');
const RE_DAUER = new RegExp(`${STICHWORT}${LUECKE}(\\d{1,3})\\s*(?:kalender|calendar\\s)?(tagen|tage|tag|days|day|wochen|woche|weeks|week|monate|monat|months|month)\\b`, 'i');
const NICHT_BIS = /\b(ab|from|seit|since)\b/i;

function lokalerTag(iso, zone) {
	const DT = luxon();
	return DT.fromJSDate(new Date(iso)).setZone(zone || 'Europe/Berlin').startOf('day');
}

/** Datum aus Tag/Monat/(Jahr); ohne Jahr das nächste Vorkommen ab dem Versandtag. */
function datumBauen(tag, monat, jahr, versand) {
	const DT = luxon();
	let j = jahr ? Number(jahr) : versand.year;
	if (jahr && String(jahr).length === 2) j = 2000 + Number(jahr);
	let d = DT.fromObject({ year: j, month: Number(monat), day: Number(tag) }, { zone: versand.zoneName });
	if (!d.isValid) return null;
	if (!jahr && d < versand) d = d.plus({ years: 1 });
	return d;
}

/**
 * "Gültig bis" aus dem Angebotstext. Erkennt "gültig bis 31.01.2027", "Bindefrist: 31.1.", "gilt bis 31. Januar",
 * "valid until January 31, 2027" und Dauern wie "gültig für 30 Tage" / "Bindefrist 4 Wochen" / "valid for 14 days".
 * Nur Daten vom Versandtag bis ein Jahr danach. "gültig ab …" zählt nicht.
 * @returns {string|null} 'YYYY-MM-DD'
 */
function gueltigBis({ betreff, inhalt, gesendet_am, zone }) {
	if (!Number.isFinite(new Date(gesendet_am).getTime())) return null;
	const t = `${klartext(betreff)} \n ${klartext(inhalt)}`;
	const versand = lokalerTag(gesendet_am, zone);
	const kandidaten = [];
	const pruefe = (re, bauen) => {
		const m = re.exec(t);
		if (!m || NICHT_BIS.test(m[1])) return;
		const d = bauen(m);
		if (d && d.isValid) kandidaten.push({ index: m.index, d });
	};
	pruefe(RE_DATUM, (m) => datumBauen(m[2], m[3], m[4], versand));
	pruefe(RE_MONAT, (m) => datumBauen(m[2], MONATE[m[3].toLowerCase()], m[4], versand));
	pruefe(RE_MONAT_EN, (m) => datumBauen(m[3], MONATE[m[2].toLowerCase()], m[4], versand));
	pruefe(RE_DAUER, (m) => {
		const n = Number(m[2]);
		const e = m[3].toLowerCase();
		if (!n) return null;
		if (/^(woche|wochen|week|weeks)$/.test(e)) return versand.plus({ weeks: n });
		if (/^(monat|monate|month|months)$/.test(e)) return versand.plus({ months: n });
		return versand.plus({ days: n });
	});
	const gueltig = kandidaten.filter((k) => k.d >= versand && k.d <= versand.plus({ days: 366 })).sort((a, b) => a.index - b.index);
	return gueltig.length ? gueltig[0].d.toISODate() : null;
}

/** Betrag und Gültigkeit einer Angebots-Mail. */
function details({ betreff, inhalt, gesendet_am, zone }) {
	return { betrag: betragLesen({ betreff, inhalt }), gueltig_bis: gueltigBis({ betreff, inhalt, gesendet_am, zone }) };
}

// ---------------------------------------------------------------- Frist
/** Tage bis zum Nachfassen: große Angebote (Einstellung grosse_angebote) früher, sonst die normalen Tage. */
function tageFuer(cfg, betrag, tage) {
	const g = (cfg && cfg.grosse_angebote) || {};
	const ab = Number(g.ab_betrag);
	const kurz = Number(g.tage);
	const b = Number(betrag);
	if (betrag === null || betrag === undefined || betrag === '') return tage;
	if (ab > 0 && Number.isFinite(b) && b >= ab && Number.isInteger(kurz) && kurz >= 1 && kurz <= 30) return Math.min(tage, kurz);
	return tage;
}

// ---------------------------------------------------------------- Werktage (Feiertage, freie Tage)
const BUNDESLAENDER = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'];

/** Zählt die Frist in Werktagen? Nur bei frist_art 'werktage' (fehlt das Feld: Kalendertage wie bisher). */
function inWerktagen(cfg) {
	return !!cfg && cfg.frist_art === 'werktage';
}

function uhrzeit(s, d) {
	const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text(s));
	return m ? { hour: Number(m[1]), minute: Number(m[2]) } : d;
}

function arbeitstage(cfg) {
	const t = cfg && cfg.geschaeftszeiten && cfg.geschaeftszeiten.tage;
	const l = Array.isArray(t) ? t.map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x <= 7) : [];
	return l.length ? l : [1, 2, 3, 4, 5];
}

/** freie_tage für ein Jahr: 'MM-DD' gilt jedes Jahr, 'YYYY-MM-DD' nur in diesem Jahr. */
function freieTage(cfg, jahr) {
	const l = (cfg && Array.isArray(cfg.freie_tage) ? cfg.freie_tage : []).map(text);
	return l.map((x) => (/^\d{2}-\d{2}$/.test(x) ? `${jahr}-${x}` : x)).filter((x) => x.startsWith(`${jahr}-`) && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(x));
}

/**
 * Ist der Tag (Luxon-Datum in der Zeitzone des Kunden) ein Werktag? Wochentag aus geschaeftszeiten.tage,
 * kein gesetzlicher Feiertag (bundesweit, mit bundesland auch regional), kein freier Tag (freie_tage).
 * @param feiertage fristen.feiertage(jahr, region, zusaetzliche) → { 'YYYY-MM-DD': Name }; ohne: nur freie_tage
 */
function istWerktag(tag, cfg, feiertage, cache = {}) {
	if (!arbeitstage(cfg).includes(tag.weekday)) return false;
	const j = tag.year;
	if (!cache[j]) {
		const frei = freieTage(cfg, j);
		const region = BUNDESLAENDER.includes(text(cfg && cfg.bundesland).toUpperCase()) ? text(cfg.bundesland).toUpperCase() : '';
		const liste = {};
		if (typeof feiertage === 'function') Object.assign(liste, feiertage(j, region, []));
		for (const f of frei) liste[f] = 'frei';
		cache[j] = liste;
	}
	return !cache[j][tag.toISODate()];
}

function inGeschaeftszeit(t, cfg) {
	const g = (cfg && cfg.geschaeftszeiten) || {};
	const von = uhrzeit(g.von, { hour: 8, minute: 0 });
	const bis = uhrzeit(g.bis, { hour: 17, minute: 0 });
	const m = t.hour * 60 + t.minute;
	if (m > bis.hour * 60 + bis.minute) return t.set({ ...bis, second: 0, millisecond: 0 });
	if (m < von.hour * 60 + von.minute) return t.set({ ...von, second: 0, millisecond: 0 });
	return t;
}

/**
 * Fällig nach `tage` Werktagen: gleiche Uhrzeit wie der Start, am N-ten Werktag nach dem Starttag; nach
 * Geschäftsschluss → Geschäftsschluss, vor Geschäftsbeginn → Geschäftsbeginn (am selben Werktag).
 * Beispiel: Freitag 16 Uhr + 3 Werktage → Mittwoch 16 Uhr; über Ostern zählen Karfreitag und Ostermontag nicht.
 */
function faelligWerktage(start, tage, cfg, feiertage) {
	const c = cfg || {};
	const DT = luxon();
	const s = new Date(start);
	if (!Number.isFinite(s.getTime())) throw new Error(`Ungültiger Zeitpunkt "${start}"`);
	const n = Math.round(Number(tage));
	if (!Number.isFinite(n) || n < 0) throw new Error(`Ungültige Tage "${tage}"`);
	let t = DT.fromJSDate(s).setZone(c.zeitzone || 'Europe/Berlin');
	const cache = {};
	let gezaehlt = 0;
	for (let schutz = 0; gezaehlt < n || (n === 0 && !istWerktag(t, c, feiertage, cache)); schutz++) {
		if (schutz > 3700) throw new Error('Keine Werktage gefunden (geschaeftszeiten.tage / freie_tage prüfen)');
		t = t.plus({ days: 1 });
		if (istWerktag(t, c, feiertage, cache)) gezaehlt++;
	}
	return new Date(inGeschaeftszeit(t, c).toMillis()).toISOString();
}

/** Nachfass-Zeitpunkt vor Ablauf in Werktagen: `vor` Werktage vor gueltig_bis um 12 Uhr (bei 0: letzter Werktag bis dahin). */
function vorAblaufWerktage(gueltig_bis, vor, cfg, feiertage) {
	const c = cfg || {};
	const DT = luxon();
	let d = DT.fromISO(`${gueltig_bis}T12:00:00`, { zone: c.zeitzone || 'Europe/Berlin' });
	if (!d.isValid) return null;
	const cache = {};
	let gezaehlt = 0;
	for (let schutz = 0; gezaehlt < vor || (vor === 0 && !istWerktag(d, c, feiertage, cache)); schutz++) {
		if (schutz > 3700) return null;
		d = d.minus({ days: 1 });
		if (istWerktag(d, c, feiertage, cache)) gezaehlt++;
	}
	return inGeschaeftszeit(d, c);
}

/**
 * Fälligkeit nach `tage`: in Werktagen (frist_art 'werktage', mit Feiertagen) oder wie bisher in Kalendertagen.
 * @param zeit { faelligAm: angebote.faelligAm, feiertage: fristen.feiertage }
 */
function faellig(start, tage, cfg, zeit = {}) {
	if (inWerktagen(cfg)) return faelligWerktage(start, tage, cfg, zeit.feiertage);
	return zeit.faelligAm(start, tage, cfg);
}

/**
 * Fälligkeit des ersten Nachfassens. Normal nach `tage` (bei großen Angeboten früher), in Werktagen oder Kalendertagen
 * (frist_art). Steht "gültig bis" im Angebot und läuft es vorher ab, wird `vor_ablauf_tage` (Standard 2) Tage vor
 * Ablauf um 12 Uhr nachgefasst, aber nie früher als einen Tag nach dem Versand (dann bleibt es bei der normalen Frist).
 * @param p.faelligAm angebote.faelligAm (Geschäftszeiten, Kalendertage)
 * @param p.feiertage fristen.feiertage (nur für Werktage)
 * @returns {{ faellig_am: string, wegen: 'normal'|'gross'|'ablauf' }}
 */
function frist({ start, tage, cfg, gueltig_bis, betrag, faelligAm, feiertage }) {
	const c = cfg || {};
	const t = tageFuer(c, betrag, tage);
	const werktage = inWerktagen(c);
	const normal = faellig(start, t, c, { faelligAm, feiertage });
	const wegen = t < tage ? 'gross' : 'normal';
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text(gueltig_bis))) return { faellig_am: normal, wegen };
	const vor = Number.isInteger(Number(c.vor_ablauf_tage)) && Number(c.vor_ablauf_tage) >= 0 ? Number(c.vor_ablauf_tage) : 2;
	const DT = luxon();
	let vorAblauf;
	if (werktage) {
		const ziel = vorAblaufWerktage(gueltig_bis, vor, c, feiertage);
		if (!ziel || (ziel.toMillis() - new Date(start).getTime()) / TAG_MS < 1) return { faellig_am: normal, wegen };
		vorAblauf = new Date(ziel.toMillis()).toISOString();
	} else {
		const ziel = DT.fromISO(`${gueltig_bis}T12:00:00`, { zone: c.zeitzone || 'Europe/Berlin' }).minus({ days: vor });
		if (!ziel.isValid) return { faellig_am: normal, wegen };
		const zielTage = (ziel.toMillis() - new Date(start).getTime()) / TAG_MS;
		if (zielTage < 1) return { faellig_am: normal, wegen };
		vorAblauf = faelligAm(start, zielTage, c);
	}
	return new Date(vorAblauf).getTime() < new Date(normal).getTime() ? { faellig_am: vorAblauf, wegen: 'ablauf' } : { faellig_am: normal, wegen };
}

// ---------------------------------------------------------------- Texte
function datumDe(iso, zone) {
	const DT = luxon();
	const d = DT.fromISO(text(iso), { zone: zone || 'Europe/Berlin' });
	return d.isValid ? d.toFormat('dd.MM.yyyy') : '';
}

function datumEn(iso, zone) {
	const DT = luxon();
	const d = DT.fromISO(text(iso), { zone: zone || 'Europe/Berlin' }).setLocale('en-GB');
	return d.isValid ? d.toFormat('d MMMM yyyy') : '';
}

/** Ist "gültig bis" heute oder später (Ortszeit)? */
function nochGueltig(gueltig_bis, jetzt, zone) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text(gueltig_bis))) return false;
	return text(gueltig_bis) >= lokalerTag(jetzt, zone).toISODate();
}

/** Satz für den Nachfass-Entwurf, solange das Angebot gültig ist (sonst null). */
function gueltigSatz({ gueltig_bis, jetzt, sprache, anrede_stil, zone }) {
	if (!nochGueltig(gueltig_bis, jetzt, zone)) return null;
	if (sprache === 'en') return `Our offer is valid until ${datumEn(gueltig_bis, zone)}.`;
	if (anrede_stil === 'Du') return `Unser Angebot gilt noch bis zum ${datumDe(gueltig_bis, zone)}.`;
	return `Unser Angebot ist noch bis zum ${datumDe(gueltig_bis, zone)} gültig.`;
}

function euro(n) {
	return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(n));
}

function hatBetrag(b) {
	return b !== null && b !== undefined && b !== '' && Number.isFinite(Number(b)) && Number(b) > 0;
}

/** Zusatzzeilen für die Teams-Karte: Angebotswert und Gültigkeit (mit Hinweis, wenn es bald abläuft). */
function kartenZeilen({ betrag, gueltig_bis, jetzt, zone }) {
	const zeilen = [];
	if (hatBetrag(betrag)) zeilen.push(`Angebotswert: ${euro(betrag)}`);
	if (/^\d{4}-\d{2}-\d{2}$/.test(text(gueltig_bis))) {
		const heute = lokalerTag(jetzt, zone);
		const DT = luxon();
		const tage = Math.round(DT.fromISO(gueltig_bis, { zone: zone || 'Europe/Berlin' }).diff(heute, 'days').days);
		const hinweis = tage < 0 ? ' – abgelaufen' : tage === 0 ? ' – läuft heute ab' : tage === 1 ? ' – läuft morgen ab' : tage <= 7 ? ` – läuft in ${tage} Tagen ab` : '';
		zeilen.push(`Gültig bis: ${datumDe(gueltig_bis, zone)}${hinweis}`);
	}
	return zeilen;
}

// ---------------------------------------------------------------- Wochenbericht
/**
 * Wochenbericht der letzten abgeschlossenen Kalenderwoche (Montag 0 Uhr bis Sonntag 24 Uhr, Ortszeit) aus den Zeilen
 * von ips_angebote (nur dieser Kunde). Läuft der Bericht montags, ist das die Vorwoche.
 * @returns {{ zahlen: object, karte: object }}
 */
function wochenbericht({ zeilen, jetzt, zone, kunde_name }) {
	const tz = zone || 'Europe/Berlin';
	const DT = luxon();
	const wocheStart = DT.fromJSDate(new Date(jetzt)).setZone(tz).startOf('week');
	const bis = wocheStart.toMillis();
	const von = wocheStart.minus({ weeks: 1 }).toMillis();
	const imZeitraum = (iso) => { const t = new Date(iso).getTime(); return Number.isFinite(t) && t >= von && t < bis; };
	const z = (zeilen || []).filter((x) => x && x.angebot_id);
	const summe = (l) => l.reduce((s, x) => s + (hatBetrag(x.betrag) ? Number(x.betrag) : 0), 0);
	const verschickt = z.filter((x) => imZeitraum(x.gesendet_am));
	const beantwortet = z.filter((x) => x.status === 'beantwortet' && imZeitraum(x.erledigt_am));
	const nachNachfassen = beantwortet.filter((x) => Number(x.nachfass_nr) >= 1);
	const ohneAntwort = z.filter((x) => x.status === 'nachgefasst' && imZeitraum(x.erledigt_am));
	const unzustellbar = z.filter((x) => x.status === 'beendet' && x.grund === 'unzustellbar' && imZeitraum(x.erledigt_am));
	const offen = z.filter((x) => x.status === 'offen');
	const heute = lokalerTag(jetzt, tz).toISODate();
	const inSieben = lokalerTag(jetzt, tz).plus({ days: 7 }).toISODate();
	const laeuftAb = offen.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(text(x.gueltig_bis)) && x.gueltig_bis >= heute && x.gueltig_bis <= inSieben);
	const zahlen = {
		verschickt: verschickt.length,
		wert_verschickt: summe(verschickt),
		beantwortet: beantwortet.length,
		nach_nachfassen: nachNachfassen.length,
		wert_nach_nachfassen: summe(nachNachfassen),
		ohne_antwort: ohneAntwort.length,
		unzustellbar: unzustellbar.length,
		offen: offen.length,
		offen_nachgefasst: offen.filter((x) => Number(x.nachfass_nr) >= 1).length,
		wert_offen: summe(offen),
		laeuft_ab: laeuftAb.length,
	};
	const start = DT.fromMillis(von).setZone(tz);
	const ende = DT.fromMillis(bis - 1).setZone(tz);
	const zeitraum = `KW ${start.weekNumber} · ${start.toFormat('dd.MM.')}–${ende.toFormat('dd.MM.yyyy')}`;
	const mitWert = (n, w) => (w > 0 ? `${n} (${euro(w)})` : String(n));
	const facts = [
		['Verschickt', mitWert(zahlen.verschickt, zahlen.wert_verschickt)],
		['Beantwortet', String(zahlen.beantwortet)],
		['davon erst nach dem Nachfassen', mitWert(zahlen.nach_nachfassen, zahlen.wert_nach_nachfassen)],
		['Nachgefasst, ohne Antwort', String(zahlen.ohne_antwort)],
		['Unzustellbar', String(zahlen.unzustellbar)],
		['Noch offen', `${zahlen.offen}${zahlen.offen_nachgefasst ? ` (davon ${zahlen.offen_nachgefasst} schon nachgefasst)` : ''}`],
		['Offener Angebotswert', zahlen.wert_offen > 0 ? euro(zahlen.wert_offen) : '–'],
		['Gültigkeit läuft in 7 Tagen ab', String(zahlen.laeuft_ab)],
	].map(([title, value]) => ({ title, value }));
	const leer = !zahlen.verschickt && !zahlen.beantwortet && !zahlen.ohne_antwort && !zahlen.unzustellbar && !zahlen.offen;
	const fazit = leer
		? 'In dieser Woche gab es keine Angebote.'
		: zahlen.nach_nachfassen
			? `${zahlen.nach_nachfassen} Angebot${zahlen.nach_nachfassen === 1 ? ' wurde' : 'e wurden'} erst nach dem Nachfassen beantwortet.`
			: null;
	const karte = {
		type: 'AdaptiveCard',
		$schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
		version: '1.4',
		body: [
			{ type: 'TextBlock', text: 'Wochenbericht Angebote', weight: 'bolder', size: 'medium', color: 'accent', wrap: true },
			{ type: 'TextBlock', text: [text(kunde_name).trim(), zeitraum].filter(Boolean).join(' · '), isSubtle: true, spacing: 'None', wrap: true },
			{ type: 'FactSet', facts, spacing: 'Medium' },
			...(fazit ? [{ type: 'TextBlock', text: fazit, wrap: true, spacing: 'Medium', weight: zahlen.nach_nachfassen ? 'bolder' : 'default' }] : []),
		],
	};
	return { zahlen, karte, zeitraum: { von, bis } };
}

module.exports = { BUNDESLAENDER, zahlLesen, betragLesen, gueltigBis, details, tageFuer, inWerktagen, freieTage, istWerktag, faelligWerktage, vorAblaufWerktage, faellig, frist, nochGueltig, gueltigSatz, kartenZeilen, euro, wochenbericht };
