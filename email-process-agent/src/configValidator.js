'use strict';
// Prüft und normalisiert die Kunden-Config (Masterprompt 4.2, 4.3, B1).
// Jeder Fehler führt zum harten Abbruch (424). Es wird nie mit Default-Annahmen weitergearbeitet.

const FELDTYPEN = ['text', 'plz', 'datum', 'zahl', 'email', 'telefon', 'enum'];

// Erlaubte Schlüssel der Validierungsregel je Feldtyp (Tippfehler sollen auffallen).
const REGEL_SCHLUESSEL = {
	text: ['min_laenge', 'max_laenge', 'regex', 'person'],
	plz: ['regex', 'laender'],
	datum: ['min_tage_ab_heute', 'max_tage_ab_heute'],
	zahl: ['min', 'max', 'ganzzahl'],
	email: ['regex'],
	telefon: ['min_ziffern', 'max_ziffern'],
	enum: ['werte'],
};

const LLM_AUFGABEN = ['klassifizierung', 'extraktion', 'entwurf'];
const EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
// Telegram-Chat-ID: Zahl (Gruppen negativ) oder @kanalname (nur Testkanal telegram_test)
const TELEGRAM_CHAT = /^(-?\d{3,20}|@[A-Za-z0-9_]{5,32})$/;
const FELDNAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

// ---------------------------------------------------------------- Gebuchte Bereiche (Baukasten)
// Je Bereich eine Ja/Nein-Spalte in epa_config_allgemein (nur IPS schaltet, nicht der Kunde im Sheet).
// Regeln eines Bereichs auf "Nein" dürfen schon ausgefüllt sein; sie werden erst beim Einschalten streng geprüft.
// Steht ein Bereich auf "Nein", kennt die Erkennung ihn nicht (neue Mails dazu = kein Vorgang). Laufende Vorgänge
// dieses Bereichs laufen mit seinen (gültigen) Regeln zu Ende. Fehlen alle vier Spalten (ältere Config), gilt alles als
// eingeschaltet. Vorgangstypen, die keinem Bereich zugeordnet sind, sind immer eingeschaltet.
const BEREICHE = Object.freeze([
	{ schluessel: 'angebot', spalte: 'bereich_angebot', name: 'Angebotsanfragen', typen: ['angebot', 'angebotsanfrage', 'transport'] },
	{ schluessel: 'bestellung', spalte: 'bereich_bestellung', name: 'Bestellungen', typen: ['bestellung'] },
	{ schluessel: 'termin', spalte: 'bereich_termin', name: 'Terminanfragen', typen: ['termin', 'terminanfrage'] },
	{ schluessel: 'reklamation', spalte: 'bereich_reklamation', name: 'Reklamationen', typen: ['reklamation'] },
]);

/** Bereich eines Vorgangstyps oder null (nicht im Baukasten). */
function bereichVonTyp(typ) {
	const t = String(typ || '').trim().toLowerCase();
	return BEREICHE.find((b) => b.typen.includes(t)) || null;
}

/** Schalterstellung aus der Config-Zeile: { gesteuert, an: { angebot: true|false, … } }. */
function bereicheLesen(a) {
	const zeile = a || {};
	const gesteuert = BEREICHE.some((b) => Object.prototype.hasOwnProperty.call(zeile, b.spalte));
	const an = {};
	for (const b of BEREICHE) {
		const v = zeile[b.spalte];
		an[b.schluessel] = !gesteuert || v === true || ['true', 'ja', '1'].includes(String(v ?? '').trim().toLowerCase());
	}
	return { gesteuert, an };
}

function typAn(typ, br) {
	const b = bereichVonTyp(typ);
	return !b || br.an[b.schluessel] === true;
}

/** Übersicht für Sheet-Status und Meldungen: [{ schluessel, name, aktiv }]. */
function bereicheUebersicht(a) {
	const br = bereicheLesen(a);
	return BEREICHE.map((b) => ({ schluessel: b.schluessel, name: b.name, aktiv: br.an[b.schluessel] }));
}

function parseJson(wert, name, fehler) {
	if (wert === null || wert === undefined || wert === '') return null;
	if (typeof wert === 'object') return wert;
	try {
		return JSON.parse(wert);
	} catch {
		fehler.push(`${name}: kein gültiges JSON`);
		return null;
	}
}

function zahl(wert, name, fehler, { min = -Infinity, max = Infinity, ganz = false } = {}) {
	const n = typeof wert === 'string' && wert.trim() !== '' ? Number(wert) : wert;
	if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (ganz && !Number.isInteger(n))) {
		fehler.push(`${name}: muss ${ganz ? 'eine ganze Zahl' : 'eine Zahl'} zwischen ${min} und ${max} sein (ist "${wert}")`);
		return null;
	}
	return n;
}

function text(wert, name, fehler) {
	if (typeof wert !== 'string' || wert.trim() === '') {
		fehler.push(`${name}: fehlt`);
		return null;
	}
	return wert.trim();
}

function emailListe(wert, name, fehler, { pflicht }) {
	const liste = Array.isArray(wert) ? wert : wert ? [wert] : [];
	if (pflicht && liste.length === 0) fehler.push(`${name}: mindestens eine Adresse nötig`);
	const out = [];
	for (const e of liste) {
		if (typeof e !== 'string' || !EMAIL.test(e.trim())) fehler.push(`${name}: "${e}" ist keine gültige E-Mail-Adresse`);
		else out.push(e.trim().toLowerCase());
	}
	return out;
}

function pruefeRegex(muster, name, fehler) {
	try {
		// eslint-disable-next-line no-new
		new RegExp(muster);
		return true;
	} catch {
		fehler.push(`${name}: ungültiger regulärer Ausdruck "${muster}"`);
		return false;
	}
}

function pruefeRegel(feld, regel, praefix, fehler) {
	const r = regel || {};
	if (typeof r !== 'object' || Array.isArray(r)) {
		fehler.push(`${praefix}.validierungsregel: muss ein JSON-Objekt sein`);
		return {};
	}
	const erlaubt = REGEL_SCHLUESSEL[feld.typ] || [];
	for (const k of Object.keys(r)) {
		if (!erlaubt.includes(k)) fehler.push(`${praefix}.validierungsregel: Schlüssel "${k}" ist für Typ "${feld.typ}" nicht erlaubt (erlaubt: ${erlaubt.join(', ') || 'keine'})`);
	}
	if (r.regex !== undefined) {
		if (typeof r.regex !== 'string') fehler.push(`${praefix}.validierungsregel.regex: muss Text sein`);
		else pruefeRegex(r.regex, `${praefix}.validierungsregel.regex`, fehler);
	}
	if (r.laender !== undefined) {
		const LAENDER = ['DE', 'AT', 'CH', 'NL', 'BE', 'LU', 'DK', 'FR', 'IT', 'PL', 'CZ'];
		if (!Array.isArray(r.laender) || r.laender.length === 0 || r.laender.some(function (x) { return !LAENDER.includes(String(x).toUpperCase()); })) {
			fehler.push(praefix + '.validierungsregel.laender: Liste mit Laendercodes erwartet (' + LAENDER.join(', ') + ')');
		}
		if (r.regex !== undefined) fehler.push(praefix + '.validierungsregel: regex und laender schliessen sich aus');
	}
	for (const k of ['min_laenge', 'max_laenge', 'min_ziffern', 'max_ziffern']) {
		if (r[k] !== undefined) zahl(r[k], `${praefix}.validierungsregel.${k}`, fehler, { min: 0, max: 100000, ganz: true });
	}
	for (const k of ['min', 'max', 'min_tage_ab_heute', 'max_tage_ab_heute']) {
		if (r[k] !== undefined) zahl(r[k], `${praefix}.validierungsregel.${k}`, fehler);
	}
	const paare = [['min_laenge', 'max_laenge'], ['min_ziffern', 'max_ziffern'], ['min', 'max'], ['min_tage_ab_heute', 'max_tage_ab_heute']];
	for (const [a, b] of paare) {
		if (typeof r[a] === 'number' && typeof r[b] === 'number' && r[a] > r[b]) fehler.push(`${praefix}.validierungsregel: ${a} ist größer als ${b}`);
	}
	if (r.ganzzahl !== undefined && typeof r.ganzzahl !== 'boolean') fehler.push(`${praefix}.validierungsregel.ganzzahl: muss true/false sein`);
	if (r.person !== undefined && typeof r.person !== 'boolean') fehler.push(`${praefix}.validierungsregel.person: muss true/false sein`);
	if (feld.typ === 'enum') {
		if (!Array.isArray(r.werte) || r.werte.length === 0 || r.werte.some((w) => typeof w !== 'string' || !w.trim())) {
			fehler.push(`${praefix}.validierungsregel.werte: Typ enum braucht eine Liste erlaubter Werte`);
		}
	}
	return r;
}

function pruefePflichtfelder(zeilen, fehler) {
	const typen = {};
	const gesehen = new Set();
	(zeilen || []).forEach((z, i) => {
		const typ = typeof z.vorgangstyp === 'string' && z.vorgangstyp.trim() ? z.vorgangstyp.trim() : null;
		const name = typeof z.feldname === 'string' ? z.feldname.trim() : '';
		const p = `pflichtfelder[${typ || '?'}.${name || i}]`;
		if (!typ) fehler.push(`${p}.vorgangstyp: fehlt`);
		if (!FELDNAME.test(name)) fehler.push(`${p}.feldname: ungültig (Buchstabe am Anfang, dann Buchstaben, Ziffern, _)`);
		const schluessel = `${typ}.${name}`;
		if (gesehen.has(schluessel)) fehler.push(`${p}: Feld ist doppelt definiert`);
		gesehen.add(schluessel);
		if (!FELDTYPEN.includes(z.typ)) fehler.push(`${p}.typ: "${z.typ}" ist unbekannt (erlaubt: ${FELDTYPEN.join(', ')})`);
		const pflicht = z.pflicht === true || z.pflicht === 'ja';
		if (z.pflicht !== true && z.pflicht !== false && z.pflicht !== 'ja' && z.pflicht !== 'nein') fehler.push(`${p}.pflicht: muss ja/nein sein`);
		const baustein = typeof z.resolution_textbaustein === 'string' ? z.resolution_textbaustein.trim() : '';
		// Jedes Feld, das in einer Rückfrage vorkommen kann, braucht einen festen Baustein (Masterprompt C1).
		if (!baustein) fehler.push(`${p}.resolution_textbaustein: fehlt (Konfigurationsfehler, es wird nicht geraten)`);
		const regel = FELDTYPEN.includes(z.typ) ? pruefeRegel({ typ: z.typ }, parseJson(z.validierungsregel, `${p}.validierungsregel`, fehler), p, fehler) : {};
		const platzhalter = parseJson(z.platzhalter_muster, `${p}.platzhalter_muster`, fehler) || [];
		if (!Array.isArray(platzhalter)) fehler.push(`${p}.platzhalter_muster: muss eine Liste sein`);
		const reihenfolge = z.reihenfolge === undefined || z.reihenfolge === null ? 0 : zahl(z.reihenfolge, `${p}.reihenfolge`, fehler, { min: 0, max: 100000, ganz: true });
		if (!typ) return;
		(typen[typ] = typen[typ] || []).push({
			feldname: name,
			anzeigename: typeof z.anzeigename === 'string' && z.anzeigename.trim() ? z.anzeigename.trim() : name,
			typ: z.typ,
			pflicht,
			validierungsregel: regel || {},
			resolution_textbaustein: baustein,
			extraktions_hinweis: typeof z.extraktions_hinweis === 'string' ? z.extraktions_hinweis.trim() : '',
			platzhalter_muster: Array.isArray(platzhalter) ? platzhalter : [],
			reihenfolge: reihenfolge ?? 0,
			// Nur Darstellung der Meldungen (src/eingang.js): Block-Überschrift und kurze Beschriftung im Block.
			gruppe: typeof z.gruppe === 'string' ? z.gruppe.trim().slice(0, 60) : '',
			kurzname: typeof z.kurzname === 'string' ? z.kurzname.trim().slice(0, 60) : '',
		});
	});
	for (const [typ, felder] of Object.entries(typen)) {
		felder.sort((a, b) => a.reihenfolge - b.reihenfolge || a.feldname.localeCompare(b.feldname));
		if (!felder.some((f) => f.pflicht)) fehler.push(`pflichtfelder[${typ}]: kein Pflichtfeld definiert`);
	}
	if (Object.keys(typen).length === 0) fehler.push('pflichtfelder: keine aktiven Felder vorhanden');
	return typen;
}

function pruefeLlmProfil(wert, fehler) {
	const profil = parseJson(wert, 'llm_profil', fehler) || {};
	const out = {};
	for (const aufgabe of LLM_AUFGABEN) {
		const a = profil[aufgabe];
		const p = `llm_profil.${aufgabe}`;
		if (!a || typeof a !== 'object') {
			fehler.push(`${p}: fehlt`);
			continue;
		}
		const basis = a.basis_url === undefined || a.basis_url === null || a.basis_url === '' ? 'https://api.openai.com/v1' : String(a.basis_url).replace(/\/+$/, '');
		// https Pflicht; http nur für lokale Tests (Mock-LLM). EU-Datenresidenz z. B. über https://eu.api.openai.com/v1 [zu verifizieren].
		if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/.test(basis) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[\w./-]*)?$/.test(basis)) {
			fehler.push(`${p}.basis_url: muss eine https-URL sein`);
		}
		out[aufgabe] = {
			basis_url: basis,
			modell: text(a.modell, `${p}.modell`, fehler),
			temperatur: zahl(a.temperatur, `${p}.temperatur`, fehler, { min: 0, max: 1 }),
			timeout_ms: zahl(a.timeout_ms, `${p}.timeout_ms`, fehler, { min: 1000, max: 300000, ganz: true }),
			max_tokens: zahl(a.max_tokens, `${p}.max_tokens`, fehler, { min: 16, max: 100000, ganz: true }),
		};
	}
	return out;
}

/**
 * @param {object} allgemein Zeile aus epa_config_allgemein
 * @param {object[]} pflichtfelder Zeilen aus epa_config_pflichtfelder (nur aktive)
 * @param {{ zeitzoneGueltig?: (zone: string) => boolean }} [optionen]
 * @returns {{ gueltig: boolean, fehler: string[], config: object|null }}
 */
function validiereConfig(allgemein, pflichtfelder, optionen = {}) {
	const fehler = [];
	const a = allgemein || {};
	if (!allgemein) return { gueltig: false, fehler: ['config_allgemein: keine Zeile gefunden'], config: null };
	if (a.aktiv === false) fehler.push('config_allgemein.aktiv: Kunde ist deaktiviert');
	const hinweise = [];
	const bereiche = bereicheLesen(a);
	const typVon = (z) => (typeof z.vorgangstyp === 'string' ? z.vorgangstyp.trim() : '');
	const zeilenAn = (pflichtfelder || []).filter((z) => typAn(typVon(z), bereiche));
	const zeilenAus = (pflichtfelder || []).filter((z) => !typAn(typVon(z), bereiche));

	const kundeId = text(a.kunde_id, 'kunde_id', fehler);
	const postfach = text(a.postfach, 'postfach', fehler);
	if (postfach && !EMAIL.test(postfach)) fehler.push(`postfach: "${postfach}" ist keine gültige E-Mail-Adresse`);
	if (!['Sie', 'Du'].includes(a.anrede_stil)) fehler.push(`anrede_stil: muss "Sie" oder "Du" sein (ist "${a.anrede_stil}")`);
	const sprache = typeof a.sprache === 'string' && /^[a-z]{2}$/.test(a.sprache) ? a.sprache : (fehler.push('sprache: ISO-Code mit zwei Buchstaben, z. B. "de"'), null);
	const signatur = text(a.signatur, 'signatur', fehler);
	const kiHinweis = text(a.ki_hinweistext, 'ki_hinweistext', fehler);

	const zeitzone = text(a.zeitzone, 'zeitzone', fehler);
	if (zeitzone && optionen.zeitzoneGueltig && !optionen.zeitzoneGueltig(zeitzone)) fehler.push(`zeitzone: "${zeitzone}" ist ungültig`);
	const geschaeftszeiten = parseJson(a.geschaeftszeiten, 'geschaeftszeiten', fehler);
	if (!geschaeftszeiten || typeof geschaeftszeiten !== 'object') fehler.push('geschaeftszeiten: fehlt');
	else {
		const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
		if (!hhmm.test(geschaeftszeiten.von || '')) fehler.push('geschaeftszeiten.von: Format HH:MM');
		if (!hhmm.test(geschaeftszeiten.bis || '')) fehler.push('geschaeftszeiten.bis: Format HH:MM');
		if (hhmm.test(geschaeftszeiten.von || '') && hhmm.test(geschaeftszeiten.bis || '') && geschaeftszeiten.bis <= geschaeftszeiten.von) fehler.push('geschaeftszeiten: "bis" muss nach "von" liegen');
		if (!Array.isArray(geschaeftszeiten.tage) || !geschaeftszeiten.tage.length || geschaeftszeiten.tage.some((t) => !Number.isInteger(t) || t < 1 || t > 7)) fehler.push('geschaeftszeiten.tage: Liste mit 1 (Mo) bis 7 (So)');
	}
	const region = a.feiertage_region || null;
	const BL = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'];
	if (region !== null && !BL.includes(region)) fehler.push(`feiertage_region: "${region}" ist kein Bundesland-Kürzel`);
	const zusaetzliche = parseJson(a.zusaetzliche_feiertage, 'zusaetzliche_feiertage', fehler) || [];
	if (!Array.isArray(zusaetzliche) || zusaetzliche.some((d) => typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d))) fehler.push('zusaetzliche_feiertage: Liste von Daten im Format JJJJ-MM-TT');

	const benachrichtigung = parseJson(a.benachrichtigung, 'benachrichtigung', fehler);
	// Kunden: immer Teams. "telegram_test" ist nur für interne Tests ohne Microsoft-365-Lizenz
	// (Meldungen und Freigabe-Links per Telegram-Bot), nicht für Kunden-Configs.
	if (!benachrichtigung || !['teams', 'telegram_test'].includes(benachrichtigung.kanal)) fehler.push('benachrichtigung.kanal: "teams" (Kunden) oder "telegram_test" (nur interne Tests)');
	else if (benachrichtigung.kanal === 'teams') {
		text(benachrichtigung.team_id, 'benachrichtigung.team_id', fehler);
		text(benachrichtigung.channel_id, 'benachrichtigung.channel_id', fehler);
	} else {
		const chat = String(benachrichtigung.chat_id ?? '').trim();
		if (/^<.*>$/.test(chat) || !TELEGRAM_CHAT.test(chat)) fehler.push('benachrichtigung.chat_id: Telegram-Chat-ID (Zahl) fehlt oder ist ungültig');
		else benachrichtigung.chat_id = chat;
		const twf = String(benachrichtigung.telegram_workflow_id ?? '').trim();
		if (!/^[A-Za-z0-9]{8,32}$/.test(twf)) fehler.push('benachrichtigung.telegram_workflow_id: ID des Workflows "EPA-T2 Telegram senden (Test)" fehlt');
		else benachrichtigung.telegram_workflow_id = twf;
		const zuordnung = benachrichtigung.freigeber_chat_ids ?? {};
		if (!zuordnung || typeof zuordnung !== 'object' || Array.isArray(zuordnung)) fehler.push('benachrichtigung.freigeber_chat_ids: muss ein Objekt { "freigeber@firma.de": "Chat-ID" } sein');
		else {
			const sauber = {};
			for (const [mail, id] of Object.entries(zuordnung)) {
				if (!EMAIL.test(mail)) fehler.push(`benachrichtigung.freigeber_chat_ids: "${mail}" ist keine E-Mail-Adresse`);
				else if (!TELEGRAM_CHAT.test(String(id ?? '').trim())) fehler.push(`benachrichtigung.freigeber_chat_ids: Chat-ID für "${mail}" ist ungültig`);
				else sauber[mail.toLowerCase()] = String(id).trim();
			}
			benachrichtigung.freigeber_chat_ids = sauber;
		}
	}

	// Postfach-Workflow (EPA-00-Kopie) für Entwürfe und Versand; Pflicht erst für Rückfragen (EPA-02 prüft).
	const pwf = typeof a.postfach_workflow_id === 'string' ? a.postfach_workflow_id.trim() : '';
	if (pwf && !/^[A-Za-z0-9]{8,32}$/.test(pwf) && !/^<.*>$/.test(pwf)) fehler.push(`postfach_workflow_id: "${pwf}" ist keine Workflow-ID`);
	const fbu = typeof a.freigabe_basis_url === 'string' ? a.freigabe_basis_url.trim().replace(/\/+$/, '') : '';
	if (fbu && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/.test(fbu)) fehler.push('freigabe_basis_url: muss eine https-URL sein');

	const config = {
		postfach_workflow_id: /^[A-Za-z0-9]{8,32}$/.test(pwf) ? pwf : null,
		freigabe_basis_url: fbu || null,
		kunde_id: kundeId,
		postfach: postfach ? postfach.toLowerCase() : null,
		anrede_stil: a.anrede_stil,
		sprache,
		signatur,
		ki_hinweistext: kiHinweis,
		frist_stunden: zahl(a.frist_stunden, 'frist_stunden', fehler, { min: 1, max: 2000 }),
		frist_nur_geschaeftszeit: a.frist_nur_geschaeftszeit === true,
		// Vorgangsnummer zusätzlich im Betreff der Rückfrage (Standard: nur im Mailtext, damit der Verlauf beim Kunden zusammenbleibt)
		vorgangsnummer_im_betreff: a.vorgangsnummer_im_betreff === true,
		max_runden: zahl(a.max_runden, 'max_runden', fehler, { min: 1, max: 20, ganz: true }),
		erinnerung_intervall_stunden: zahl(a.erinnerung_intervall_stunden, 'erinnerung_intervall_stunden', fehler, { min: 1, max: 2000 }),
		anzahl_erinnerungen: zahl(a.anzahl_erinnerungen, 'anzahl_erinnerungen', fehler, { min: 0, max: 10, ganz: true }),
		zeitzone,
		geschaeftszeiten,
		feiertage_region: region,
		zusaetzliche_feiertage: Array.isArray(zusaetzliche) ? zusaetzliche : [],
		benachrichtigung,
		freigeber: emailListe(parseJson(a.freigeber, 'freigeber', fehler), 'freigeber', fehler, { pflicht: true }),
		vertreter: emailListe(parseJson(a.vertreter, 'vertreter', fehler), 'vertreter', fehler, { pflicht: false }),
		zustaendigkeit: parseJson(a.zustaendigkeit, 'zustaendigkeit', fehler) || {},
		absender_allowlist: parseJson(a.absender_allowlist, 'absender_allowlist', fehler) || [],
		absender_blocklist: parseJson(a.absender_blocklist, 'absender_blocklist', fehler) || [],
		konfidenz_schwelle: zahl(a.konfidenz_schwelle, 'konfidenz_schwelle', fehler, { min: 0, max: 1 }),
		zuordnung_schwellen: parseJson(a.zuordnung_schwellen, 'zuordnung_schwellen', fehler) || { eindeutig: 80, abstand: 50, neu: 40 },
		llm_profil: pruefeLlmProfil(a.llm_profil, fehler),
		prompt_versionen: parseJson(a.prompt_versionen, 'prompt_versionen', fehler) || {},
		archivordner: typeof a.archivordner === 'string' ? a.archivordner.trim() : '', // leer = Mails nie verschieben
		// Optional: ID des Google Sheets, aus dem "EPA-09 Regeln aus Google Sheets" die Kunden-Regeln übernimmt
		config_sheet: typeof a.config_sheet === 'string' ? a.config_sheet.trim() : '',
		aufbewahrung_tage: zahl(a.aufbewahrung_tage, 'aufbewahrung_tage', fehler, { min: 1, max: 3650, ganz: true }),
		anhang_limits: parseJson(a.anhang_limits, 'anhang_limits', fehler) || {},
		leerantwort_fristverlaengerung_stunden: zahl(a.leerantwort_fristverlaengerung_stunden ?? 0, 'leerantwort_fristverlaengerung_stunden', fehler, { min: 0, max: 2000 }),
		freigabe_erinnerung_stunden: zahl(a.freigabe_erinnerung_stunden, 'freigabe_erinnerung_stunden', fehler, { min: 1, max: 2000 }),
		freigabe_ablauf_stunden: zahl(a.freigabe_ablauf_stunden, 'freigabe_ablauf_stunden', fehler, { min: 1, max: 2000 }),
		// Watchdog (M6): Hinweis, wenn so viele Geschäftsstunden keine Mail kam; leer oder 0 = aus.
		stille_alarm_stunden: zahl(a.stille_alarm_stunden ?? 0, 'stille_alarm_stunden', fehler, { min: 0, max: 2000 }),
		vorgangstypen: pruefePflichtfelder(zeilenAn, fehler),
	};
	// Bereiche: eingeschaltet, aber ohne aktive Felder -> Fehler; ausgeschaltet -> nur Hinweise, gültige Regeln bleiben für
	// laufende Vorgänge erhalten (nicht für die Erkennung neuer Mails).
	const aktiveTypen = Object.keys(config.vorgangstypen || {});
	if (bereiche.gesteuert) {
		for (const b of BEREICHE) {
			if (bereiche.an[b.schluessel] && !aktiveTypen.some((t) => bereichVonTyp(t) === b)) fehler.push(`Bereich "${b.name}" ist eingeschaltet, hat aber keine aktiven Pflichtfelder`);
		}
	}
	const ruhend = {};
	const typenAus = [...new Set(zeilenAus.map(typVon).filter(Boolean))];
	for (const t of typenAus) {
		const f = [];
		const r = pruefePflichtfelder(zeilenAus.filter((z) => typVon(z) === t), f);
		const name = (bereichVonTyp(t) || {}).name || t;
		if (f.length) hinweise.push(...f.map((m) => `Bereich "${name}" ist ausgeschaltet, Regeln vor dem Einschalten korrigieren: ${m}`));
		else if (r[t]) ruhend[t] = r[t];
	}
	config.aktive_vorgangstypen = aktiveTypen;
	config.vorgangstypen = { ...config.vorgangstypen, ...ruhend };
	config.bereiche = BEREICHE.map((b) => ({ schluessel: b.schluessel, name: b.name, aktiv: bereiche.an[b.schluessel] }));
	if (config.config_sheet && !/^[A-Za-z0-9_-]{20,100}$/.test(config.config_sheet)) fehler.push('config_sheet: keine gültige Google-Sheet-ID (der Teil der URL zwischen /d/ und /edit)');
	config.vorgangsarten = pruefeVorgangsarten(a.vorgangsarten, config.vorgangstypen, fehler, typenAus);
	config.uebersetzungen = pruefeUebersetzungen(a.uebersetzungen, config, fehler, zeilenAus.map((z) => (typeof z.feldname === 'string' ? z.feldname.trim() : '')));
	config.outlook_kategorien = pruefeKategorien(a.outlook_kategorien, fehler);
	// Kalender nur, wenn sein Bereich eingeschaltet ist (sonst ohne Fehler aus).
	const kalRoh = parseJson(a.kalender, 'kalender', []);
	const kalAus = kalRoh && typeof kalRoh === 'object' && !Array.isArray(kalRoh) && kalRoh.aktiv === true && !typAn(String(kalRoh.vorgangstyp || ''), bereiche);
	config.kalender = kalAus ? null : pruefeKalender(a.kalender, Object.fromEntries(aktiveTypen.map((t) => [t, config.vorgangstypen[t]])), fehler);
	// Angebote nachfassen (EPA-17/EPA-18): nur, wenn der Bereich des Vorgangstyps eingeschaltet ist (sonst ohne Fehler aus).
	config.angebote = pruefeAngebote(a.angebote, Object.fromEntries(aktiveTypen.map((t) => [t, config.vorgangstypen[t]])), fehler);
	// Teams-Kanäle je Meldungsart (SW Teams einrichten). Ungültige Einträge werden ignoriert, nie ein Stopp.
	config.kanaele = kanaeleLesen(a.kanaele);
	for (const liste of ['absender_allowlist', 'absender_blocklist']) {
		if (!Array.isArray(config[liste])) fehler.push(`${liste}: muss eine Liste sein`);
	}
	if (config.freigabe_ablauf_stunden !== null && config.freigabe_erinnerung_stunden !== null && config.freigabe_erinnerung_stunden >= config.freigabe_ablauf_stunden) {
		fehler.push('freigabe_erinnerung_stunden: muss kleiner als freigabe_ablauf_stunden sein');
	}
	return fehler.length ? { gueltig: false, fehler, hinweise, config: null } : { gueltig: true, fehler: [], hinweise, config };
}

/**
 * Optionale Outlook-Kategorien je Status: { "<Status>": { "name": "AI Geprüft", "farbe": "preset4" } }.
 * Fachliche Regeln (welcher Status setzt bzw. entfernt) stehen in src/kategorien.js.
 */
function pruefeKategorien(roh, fehler) {
	if (roh === undefined || roh === null || roh === '') return {};
	const k = parseJson(roh, 'outlook_kategorien', fehler);
	if (!k || typeof k !== 'object' || Array.isArray(k)) {
		if (k !== null) fehler.push('outlook_kategorien: muss ein Objekt { "<Status>": { name, farbe } } sein');
		return {};
	}
	const out = {};
	for (const [status, e] of Object.entries(k)) {
		const p = `outlook_kategorien.${status}`;
		const name = e && typeof e.name === 'string' ? e.name.trim() : '';
		if (!name || name.length > 60 || /[,;]/.test(name)) { fehler.push(`${p}.name: 1–60 Zeichen, ohne Komma/Semikolon`); continue; }
		if (e.farbe !== undefined && e.farbe !== null && !/^preset([0-9]|1[0-9]|2[0-4])$/.test(String(e.farbe))) { fehler.push(`${p}.farbe: preset0 bis preset24`); continue; }
		// frueher: alte Namen nach einer Umbenennung, damit sie von den Mails entfernt werden (src/kategorien.js)
		const frueher = Array.isArray(e.frueher) ? [...new Set(e.frueher.filter((x) => typeof x === 'string' && x.trim() && x.trim() !== name).map((x) => x.trim()))].slice(0, 10) : [];
		out[status] = frueher.length ? { name, farbe: e.farbe ? String(e.farbe) : null, frueher } : { name, farbe: e.farbe ? String(e.farbe) : null };
	}
	return out;
}

/**
 * Optional: Name und Beschreibung je Vorgangsart, z. B.
 * { "bestellung": { "name": "Bestellung", "beschreibung": "Kunde bestellt verbindlich Ware oder eine Leistung" } }.
 * Die Beschreibung bekommt die KI bei der Erkennung, der Name steht in den Meldungen. Fehlt ein Eintrag, gilt der
 * Schlüssel als Name. Jede Vorgangsart aus den Pflichtfeldern bekommt immer einen Eintrag.
 */
function pruefeVorgangsarten(roh, vorgangstypen, fehler, ausgeschaltet = []) {
	const typen = Object.keys(vorgangstypen || {});
	const leer = roh === undefined || roh === null || roh === '';
	const v = leer ? {} : parseJson(roh, 'vorgangsarten', fehler);
	if (!leer && (!v || typeof v !== 'object' || Array.isArray(v))) {
		if (v !== null) fehler.push('vorgangsarten: muss ein Objekt { "<vorgangstyp>": { name, beschreibung } } sein');
		return Object.fromEntries(typen.map((t) => [t, { name: standardName(t), beschreibung: '' }]));
	}
	for (const t of Object.keys(v || {})) if (!typen.includes(t) && !ausgeschaltet.includes(t)) fehler.push(`vorgangsarten.${t}: Vorgangsart hat keine Pflichtfelder`);
	const out = {};
	for (const t of typen) {
		const e = (v || {})[t] || {};
		const name = typeof e.name === 'string' && e.name.trim() ? e.name.trim() : standardName(t);
		const beschreibung = typeof e.beschreibung === 'string' ? e.beschreibung.trim() : '';
		if (name.length > 60) fehler.push(`vorgangsarten.${t}.name: zu lang (max. 60 Zeichen)`);
		if (beschreibung.length > 300) fehler.push(`vorgangsarten.${t}.beschreibung: zu lang (max. 300 Zeichen)`);
		out[t] = { name: name.slice(0, 60), beschreibung: beschreibung.slice(0, 300) };
	}
	return out;
}

// Teams-Kanal-IDs je Meldungsart (Zuordnung in src/kanaele.js).
/**
 * Angebote nachfassen: { aktiv, vorgangstyp (Standard transport), tage (Werktage bis zum Nachfassen, 1–30, Standard 3),
 * anzahl (Nachfass-Entwürfe je Angebot, 1–3, Standard 1) }. Leer oder aktiv !== true = aus. Ist der Bereich des
 * Vorgangstyps ausgeschaltet, ist das Nachfassen ohne Fehler aus.
 */
function pruefeAngebote(roh, aktiveVorgangstypen, fehler) {
	if (roh === undefined || roh === null || roh === '') return null;
	const a = parseJson(roh, 'angebote', fehler);
	if (!a) return null;
	if (typeof a !== 'object' || Array.isArray(a)) {
		fehler.push('angebote: muss ein Objekt sein');
		return null;
	}
	if (a.aktiv !== true) return null;
	const typ = String(a.vorgangstyp || 'transport');
	if (!(aktiveVorgangstypen || {})[typ]) return null;
	const tage = a.tage === undefined || a.tage === null || a.tage === '' ? 3 : zahl(a.tage, 'angebote.tage', fehler, { min: 1, max: 30, ganz: true });
	const anzahl = a.anzahl === undefined || a.anzahl === null || a.anzahl === '' ? 1 : zahl(a.anzahl, 'angebote.anzahl', fehler, { min: 1, max: 3, ganz: true });
	return { aktiv: true, vorgangstyp: typ, tage, anzahl };
}

const KANAL_ARTEN = ['anfragen', 'rueckfragen', 'warten', 'ansehen', 'system', 'logs']; // wie src/kanaele.js ARTEN (test/kanaele.test.js)
function kanaeleLesen(roh) {
	let o = roh;
	if (typeof roh === 'string') { try { o = roh.trim() ? JSON.parse(roh) : {}; } catch (e) { o = {}; } }
	if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
	const aus = {};
	for (const art of KANAL_ARTEN) if (typeof o[art] === 'string' && /^19:[^\s@]+@thread\.[a-z0-9]+$/i.test(o[art].trim())) aus[art] = o[art].trim();
	return aus;
}

/**
 * Optionale Kalenderprüfung für Terminanfragen: { "aktiv": true, "vorgangstyp": "termin", "datum_feld": "Wunschtermin",
 * "uhrzeit_feld": "Uhrzeit", "titel_feld": "Terminanlass", "ort_feld": "Terminort", "dauer_minuten": 60, "gueltig_stunden": 72 }.
 * Leer = aus. Geprüft wird der Kalender des Postfachs; eingetragen wird erst nach Klick im Team (EPA-15).
 */
function pruefeKalender(roh, vorgangstypen, fehler) {
	if (roh === undefined || roh === null || roh === '') return null;
	const k = parseJson(roh, 'kalender', fehler);
	if (!k) return null;
	if (typeof k !== 'object' || Array.isArray(k)) {
		fehler.push('kalender: muss ein Objekt sein');
		return null;
	}
	if (k.aktiv !== true) return null;
	const felder = (vorgangstypen || {})[k.vorgangstyp];
	if (!felder) {
		fehler.push(`kalender.vorgangstyp: "${k.vorgangstyp}" hat keine Pflichtfelder`);
		return null;
	}
	const namen = felder.map((f) => f.feldname);
	const typ = Object.fromEntries(felder.map((f) => [f.feldname, f.typ]));
	if (!namen.includes(k.datum_feld)) fehler.push(`kalender.datum_feld: "${k.datum_feld}" ist kein Feld von ${k.vorgangstyp}`);
	else if (typ[k.datum_feld] !== 'datum') fehler.push('kalender.datum_feld: muss ein Feld vom Typ "datum" sein');
	for (const opt of ['uhrzeit_feld', 'titel_feld', 'ort_feld']) {
		if (k[opt] !== undefined && k[opt] !== null && k[opt] !== '' && !namen.includes(k[opt])) fehler.push(`kalender.${opt}: "${k[opt]}" ist kein Feld von ${k.vorgangstyp}`);
	}
	const dauer = k.dauer_minuten === undefined ? 60 : zahl(k.dauer_minuten, 'kalender.dauer_minuten', fehler, { min: 15, max: 480, ganz: true });
	const gueltig = k.gueltig_stunden === undefined ? 72 : zahl(k.gueltig_stunden, 'kalender.gueltig_stunden', fehler, { min: 1, max: 720, ganz: true });
	return {
		aktiv: true,
		vorgangstyp: k.vorgangstyp,
		datum_feld: k.datum_feld,
		uhrzeit_feld: k.uhrzeit_feld || null,
		titel_feld: k.titel_feld || null,
		ort_feld: k.ort_feld || null,
		dauer_minuten: dauer,
		gueltig_stunden: gueltig,
	};
}

function standardName(typ) {
	const s = String(typ).replace(/_/g, ' ');
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Optionale Übersetzungen für Rückfragen in der Sprache der Kundenmail, z. B. Englisch:
 * { "en": { "signatur": "...", "ki_hinweistext": "...", "textbausteine": { "<Feldname>": "..." } } }
 * Jede Sprache braucht Signatur, KI-Hinweis und einen Textbaustein für jedes aktive Feld, sonst gilt die Config als fehlerhaft.
 */
function pruefeUebersetzungen(roh, config, fehler, felderAus = []) {
	if (roh === undefined || roh === null || roh === '') return {};
	const u = parseJson(roh, 'uebersetzungen', fehler);
	if (!u || typeof u !== 'object' || Array.isArray(u)) {
		if (u !== null) fehler.push('uebersetzungen: muss ein Objekt { "<sprache>": {...} } sein');
		return {};
	}
	// Pflicht nur für eingeschaltete Bereiche; Texte für ausgeschaltete Bereiche dürfen schon da sein.
	const feldnamen = new Set((config.aktive_vorgangstypen || Object.keys(config.vorgangstypen || {})).flatMap((t) => (config.vorgangstypen[t] || []).map((f) => f.feldname)));
	const erlaubt = new Set([...Object.values(config.vorgangstypen || {}).flat().map((f) => f.feldname), ...felderAus]);
	const out = {};
	for (const [sprache, e] of Object.entries(u)) {
		const p = `uebersetzungen.${sprache}`;
		if (!/^[a-z]{2}$/.test(sprache)) { fehler.push(`${p}: Sprache als ISO-Code mit zwei Buchstaben, z. B. "en"`); continue; }
		if (sprache === config.sprache) { fehler.push(`${p}: ist bereits die Hauptsprache (sprache)`); continue; }
		if (!e || typeof e !== 'object' || Array.isArray(e)) { fehler.push(`${p}: muss ein Objekt sein`); continue; }
		const sig = text(e.signatur, `${p}.signatur`, fehler);
		const ki = text(e.ki_hinweistext, `${p}.ki_hinweistext`, fehler);
		const tb = e.textbausteine && typeof e.textbausteine === 'object' && !Array.isArray(e.textbausteine) ? e.textbausteine : null;
		if (!tb) { fehler.push(`${p}.textbausteine: fehlt`); continue; }
		for (const f of feldnamen) if (typeof tb[f] !== 'string' || !tb[f].trim()) fehler.push(`${p}.textbausteine.${f}: fehlt`);
		for (const f of Object.keys(tb)) if (!erlaubt.has(f)) fehler.push(`${p}.textbausteine.${f}: Feld ist unbekannt`);
		out[sprache] = { signatur: sig, ki_hinweistext: ki, textbausteine: tb };
	}
	return out;
}

module.exports = { FELDTYPEN, REGEL_SCHLUESSEL, LLM_AUFGABEN, BEREICHE, bereichVonTyp, bereicheLesen, bereicheUebersicht, validiereConfig };
