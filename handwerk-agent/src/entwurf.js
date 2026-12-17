'use strict';
// Rückfrage-Entwurf (Masterprompt C1, C2; Bauplan 5.5).
// Das LLM liefert nur die Hülle (Anrede, Einleitung, Schluss) als getrennte Felder. Die festen Textbausteine,
// die Signatur und der KI-Hinweis werden hier deterministisch eingesetzt. Damit stehen die Bausteine
// konstruktionsbedingt wortgleich in der Mail. Die Hülle wird geprüft; bei Verstoß gilt das Template-Gerüst (Fallback).

const MAX = Object.freeze({ anrede: 80, einleitung: 400, schluss: 300, gesamt: 600 });

// Zusage- und Fakten-Wörter, die in der Hülle nichts verloren haben (Wortanfänge, klein).
const VERBOTEN = Object.freeze([
	'garantier', 'zusag', 'zusich', 'verbindlich', 'kostenlos', 'gratis', 'preis', 'rabatt', 'euro', 'versprech',
	'spätestens', 'innerhalb von', 'bis zum', 'sofort', 'umgehend', 'bestätigen wir', 'guarantee', 'free of charge', 'price', 'discount',
	// Reklamationen: keine Zusage von Ersatz, Gutschrift oder Entschädigung (entscheidet immer ein Mensch)
	'gutschrift', 'erstatt', 'ersatzliefer', 'neulieferung', 'entschädig', 'kulanz', 'schadensersatz', 'schadenersatz',
	'refund', 'credit note', 'compensat', 'replacement', 'reimburs',
]);

function normalisiereLeerraum(s) {
	return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** Anzeigename des Kunden für die Anrede: nur Buchstaben, Leerzeichen, Bindestrich, Punkt; sonst leer. */
function sichererName(name) {
	const n = normalisiereLeerraum(name).replace(/^["']|["']$/g, '');
	if (!n || n.length > 60 || n.includes('@')) return '';
	return /^[\p{L}][\p{L} .'-]*$/u.test(n) ? n : '';
}

/**
 * Antwortsprache: die erkannte Sprache der Kundenmail, wenn die Config dafür Übersetzungen hat; sonst die Hauptsprache.
 * Liefert eine Config-Sicht, in der sprache, signatur, ki_hinweistext und textbausteine zur Antwortsprache passen.
 */
function sprachConfig(config, erkannteSprache) {
	const c = config || {};
	const s = String(erkannteSprache || '').trim().toLowerCase();
	const u = c.uebersetzungen && s && s !== c.sprache ? c.uebersetzungen[s] : null;
	if (!u) return { ...c, textbausteine: null };
	return { ...c, sprache: s, signatur: u.signatur, ki_hinweistext: u.ki_hinweistext, textbausteine: u.textbausteine };
}

/**
 * Name für die Anrede: der erkannte Ansprechpartner (Feld mit Regel person), sonst leer (neutrale Anrede).
 * Bewusst nicht der Absendername: der gehört oft zu einem Sammelpostfach oder einem Weiterleitenden.
 * Die Rückfrage geht immer an den Absender. Ist der Absender erkennbar eine andere Person als der Ansprechpartner
 * (z. B. ein Kollege leitet die Anfrage weiter), wäre "Guten Tag <Ansprechpartner>" an ihn falsch: dann neutral.
 * @param {string} [absenderName] Anzeigename des Absenders der Kundenmail
 */
function ansprechpartner(extrahierteDaten, felder, absenderName) {
	const d = extrahierteDaten && typeof extrahierteDaten === 'object' ? extrahierteDaten : {};
	for (const f of felder || []) {
		const r = f.validierungsregel || {};
		if (f.typ !== 'text' || r.person !== true) continue;
		const w = d[f.feldname] && d[f.feldname].wert;
		const n = sichererName(w);
		if (n) return andererAbsender(n, absenderName) ? '' : n;
	}
	return '';
}

/** Absender ist eine Person (mindestens Vor- und Nachname) ohne gemeinsamen Namensteil mit dem Ansprechpartner. */
function andererAbsender(name, absenderName) {
	const a = sichererName(absenderName);
	if (!a) return false;
	const teile = (s) => s.toLowerCase().split(/[\s.]+/).filter((t) => t.length > 1);
	const at = teile(a);
	if (at.length < 2) return false;
	const nt = new Set(teile(name));
	return !at.some((t) => nt.has(t));
}

/** Feste Bausteine der fehlenden Felder in Config-Reihenfolge. Fehlender Baustein = Konfigurationsfehler. */
// Widersprüchliche Angaben (Härtetest final): statt "Bitte nennen Sie …" eine Bitte um Bestätigung mit den Werten.
function wertText(w, f) {
	const s = String(w ?? '').replace(/[\r\n"„“]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
	return f && f.typ === 'datum' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('.') : s;
}
function bestaetigungsText(f, werte, sprache) {
	const w = [...new Set((werte || []).map((x) => wertText(x, f)).filter(Boolean))];
	if (w.length < 2) return null;
	if (sprache === 'en') {
		const liste = w.map((x) => `"${x}"`);
		return `Please confirm "${f.anzeigename}": we received ${liste.slice(0, -1).join(', ')} and ${liste[liste.length - 1]}. Which one is correct?`;
	}
	const liste = w.map((x) => `„${x}“`);
	return `Bitte bestätigen Sie die Angabe „${f.anzeigename}“: Wir haben ${liste.slice(0, -1).join(', ')} und ${liste[liste.length - 1]} erhalten. Welche ist richtig?`;
}

function bausteine(fehlende, felder, textbausteine, sprache) {
	const nachName = new Map((felder || []).map((f) => [f.feldname, f]));
	const fehlendeNamen = new Set((fehlende || []).map((f) => f.feldname));
	const widerspruch = new Map((fehlende || []).filter((f) => f && f.widerspruch && Array.isArray(f.widerspruch.werte)).map((f) => [f.feldname, f.widerspruch.werte]));
	const out = [];
	for (const f of felder || []) {
		if (!fehlendeNamen.has(f.feldname)) continue;
		const bestaetigen = widerspruch.has(f.feldname) ? bestaetigungsText(f, widerspruch.get(f.feldname), sprache) : null;
		if (bestaetigen) { out.push({ feldname: f.feldname, anzeigename: f.anzeigename, text: bestaetigen }); continue; }
		const b = normalisiereLeerraum(textbausteine && textbausteine[f.feldname] ? textbausteine[f.feldname] : f.resolution_textbaustein);
		if (!b) throw new Error(`Textbaustein für Feld "${f.feldname}" fehlt`);
		out.push({ feldname: f.feldname, anzeigename: f.anzeigename, text: b });
	}
	for (const n of fehlendeNamen) if (!nachName.has(n)) throw new Error(`Feld "${n}" ist in der Config unbekannt`);
	return out;
}

/** Template-Gerüst ohne LLM (Fallback). */
function vorlage({ anrede_stil: stil, sprache }, name) {
	const n = sichererName(name);
	if (sprache === 'en') {
		return {
			anrede: n ? `Dear ${n},` : 'Hello,',
			einleitung: 'Thank you for your message. To process your request, we still need the following information:',
			schluss: 'Thank you in advance for your reply.',
		};
	}
	if (stil === 'Du') {
		return {
			anrede: n ? `Hallo ${n},` : 'Hallo,',
			einleitung: 'vielen Dank für deine Nachricht. Damit wir dein Anliegen bearbeiten können, brauchen wir noch folgende Angaben:',
			schluss: 'Vielen Dank für deine Rückmeldung.',
		};
	}
	return {
		anrede: n ? `Guten Tag ${n},` : 'Guten Tag,',
		einleitung: 'vielen Dank für Ihre Nachricht. Damit wir Ihr Anliegen bearbeiten können, benötigen wir noch folgende Angaben:',
		schluss: 'Vielen Dank für Ihre Rückmeldung.',
	};
}

/**
 * Rückfrage ab Runde 2: feste, kurze Hülle ohne KI. Der Kunde hat schon geantwortet; ein erneutes "Danke für Ihre
 * Anfrage" und eine Wiederholung der erhaltenen Angaben wirken doppelt. Einzahl/Mehrzahl nach Anzahl der Bausteine.
 */
function vorlageFolgerunde({ anrede_stil: stil, sprache }, name, anzahl) {
	const n = sichererName(name);
	const mehr = anzahl !== 1;
	if (sprache === 'en') {
		return {
			anrede: n ? `Dear ${n},` : 'Hello,',
			einleitung: `Thank you for your reply. To complete your request, we still need the following ${mehr ? 'information' : 'detail'}:`,
			schluss: 'We look forward to hearing from you.',
		};
	}
	if (stil === 'Du') {
		return {
			anrede: n ? `Hallo ${n},` : 'Hallo,',
			einleitung: `danke für deine Rückmeldung. Damit wir weitermachen können, fehlt uns noch ${mehr ? 'Folgendes' : 'eine Angabe'}:`,
			schluss: 'Wir freuen uns auf deine Antwort.',
		};
	}
	return {
		anrede: n ? `Guten Tag ${n},` : 'Guten Tag,',
		einleitung: `vielen Dank für Ihre Rückmeldung. Für die weitere Bearbeitung benötigen wir noch ${mehr ? 'folgende Angaben' : 'eine Angabe'}:`,
		schluss: 'Wir freuen uns auf Ihre Antwort.',
	};
}

/** Dankt schon die Einleitung, bedankt sich der Schluss nicht noch einmal (sonst zweimal "vielen Dank"). */
const DANK = /\b(dank|danke|thank|thanks)/i;
function ohneDoppeltenDank(huelle, { anrede_stil: stil, sprache } = {}) {
	if (!huelle || !DANK.test(String(huelle.einleitung || '')) || !DANK.test(String(huelle.schluss || ''))) return huelle;
	const schluss = sprache === 'en' ? 'We look forward to hearing from you.' : stil === 'Du' ? 'Wir freuen uns auf deine Antwort.' : 'Wir freuen uns auf Ihre Antwort.';
	return { ...huelle, schluss };
}

/** Template für die Erinnerung an den Kunden (Phase E, Fall 1). Bewusst ohne LLM: deterministisch und prüfbar. */
function vorlageErinnerung({ anrede_stil: stil, sprache }, name) {
	const n = sichererName(name);
	if (sprache === 'en') {
		return {
			anrede: n ? `Dear ${n},` : 'Hello,',
			einleitung: 'we would like to kindly remind you of our previous message. To process your request, we still need the following information:',
			schluss: 'Thank you in advance for your reply.',
		};
	}
	if (stil === 'Du') {
		return {
			anrede: n ? `Hallo ${n},` : 'Hallo,',
			einleitung: 'wir möchten dich freundlich an unsere letzte Nachricht erinnern. Damit wir dein Anliegen bearbeiten können, brauchen wir noch folgende Angaben:',
			schluss: 'Vielen Dank für deine Rückmeldung.',
		};
	}
	return {
		anrede: n ? `Guten Tag ${n},` : 'Guten Tag,',
		einleitung: 'wir möchten Sie freundlich an unsere letzte Nachricht erinnern. Damit wir Ihr Anliegen bearbeiten können, benötigen wir noch folgende Angaben:',
		schluss: 'Vielen Dank für Ihre Rückmeldung.',
	};
}

/**
 * Prüft die vom LLM gelieferte Hülle. Gibt eine Liste von Verstößen zurück (leer = in Ordnung).
 * Name des Kunden darf in der Anrede stehen, sonst keine Ziffern, Beträge, URLs, Adressen, Zusagen.
 */
// Grobe Sprachprüfung der KI-Hülle: typische Wörter der jeweils anderen Sprache (gpt-4o-mini schreibt sonst gern Deutsch).
const FREMD = Object.freeze({
	en: /[äöüß]|\b(und|ihre?|ihnen|vielen|dank|guten|tag|bitte|wir|sie|für|noch|anfrage|rückmeldung|damit|benötigen|folgende)\b/i,
	de: /\b(the|thank|thanks|please|dear|regards|your|we|request|following|kind)\b/i,
});

function huellePruefen(huelle, { anrede_stil: stil, sprache } = {}) {
	const fehler = [];
	if (!huelle || typeof huelle !== 'object') return ['keine Hülle'];
	let gesamt = 0;
	for (const teil of ['anrede', 'einleitung', 'schluss']) {
		const t = normalisiereLeerraum(huelle[teil]);
		gesamt += t.length;
		if (!t) fehler.push(`${teil}: leer`);
		if (t.length > MAX[teil]) fehler.push(`${teil}: zu lang`);
		if (/\d/.test(t)) fehler.push(`${teil}: enthält Ziffern`);
		if (/[€$£]|\b(eur|usd|chf)\b/i.test(t)) fehler.push(`${teil}: enthält Währung`);
		if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(de|com|net|org|eu|io)\b)/i.test(t)) fehler.push(`${teil}: enthält Link`);
		if (/@/.test(t)) fehler.push(`${teil}: enthält E-Mail-Adresse`);
		if (/[{}[\]<>]/.test(t)) fehler.push(`${teil}: enthält Platzhalter oder Markup`);
		const klein = t.toLowerCase();
		for (const w of VERBOTEN) if (klein.includes(w)) fehler.push(`${teil}: verbotenes Wort "${w}"`);
		if (stil === 'Sie' && /\b(du|dich|dir|dein|deine|deinen|deinem|deiner|euch|euer)\b/i.test(t)) fehler.push(`${teil}: duzt statt siezt`);
		if (stil === 'Sie' && /(^|[.!?]\s+|\s)ihr\b/.test(t)) fehler.push(`${teil}: duzt statt siezt`);
	}
	if (gesamt > MAX.gesamt) fehler.push('Hülle insgesamt zu lang');
	const fremd = FREMD[sprache];
	if (fremd && ['anrede', 'einleitung', 'schluss'].some((t) => fremd.test(normalisiereLeerraum(huelle[t])))) fehler.push(`Hülle nicht in der Antwortsprache (${sprache})`);
	return [...new Set(fehler)];
}

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Editierbarer Teil als Text (für Vorschau und Bearbeiten-Formular). */
function bearbeitbarerText(huelle, bs) {
	return [normalisiereLeerraum(huelle.anrede), '', normalisiereLeerraum(huelle.einleitung), '', ...bs.map((b) => `- ${b.text}`), '', normalisiereLeerraum(huelle.schluss)].join('\n');
}

/** Fester Abschluss: Signatur und KI-Hinweis (nie vom LLM, nie im Formular änderbar). */
function abschlussText(config) {
	return [String(config.signatur || '').trim(), '', '--', String(config.ki_hinweistext || '').trim()].join('\n');
}

/** Gespeicherten Abschluss (abschlussText) wieder in Signatur und KI-Hinweis zerlegen, z. B. für bearbeitete Entwürfe. */
function abschlussTeile(abschluss) {
	const t = String(abschluss || '');
	const i = t.lastIndexOf('\n\n--\n');
	if (i < 0) return null;
	return { signatur: t.slice(0, i).trim(), ki_hinweistext: t.slice(i + 5).trim() };
}

// Vorgangsnummer im Mailtext (fest, nicht im Formular änderbar). Steht sie nicht im Betreff, bleibt die Antwort des
// Kunden in seinem Mailprogramm im selben Verlauf; schreibt er eine neue Mail und nennt die Nummer, ordnet der Agent
// sie trotzdem zu.
const REFERENZ = Object.freeze({
	de: 'Ihre Vorgangsnummer: {id} – bitte bei Rückfragen angeben.',
	en: 'Your reference number: {id} – please quote it in any reply.',
});

/** Zeile mit der Vorgangsnummer in der Sprache des Entwurfs (sprachConfig). Leer ohne gültige Vorgangs-ID. */
function referenzZeile(vorgangsId, config, erkannteSprache) {
	const id = String(vorgangsId || '').trim();
	if (!/^V-\d{4}-\d{4,}$/.test(id)) return '';
	const s = sprachConfig(config, erkannteSprache).sprache;
	return (REFERENZ[s] || (s === 'de' || !s ? REFERENZ.de : REFERENZ.en)).replace('{id}', id);
}

/** Text (bearbeitbarer Teil) -> HTML-Mail mit festem Abschluss. Text wird vollständig escaped. */
function zuHtml(text, config, referenz) {
	const absatz = (t) => esc(t).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
	const ref = referenz ? `${esc(referenz)}<br><br>` : '';
	return `<div style="font-family:Arial,sans-serif;font-size:11pt">${absatz(text)}<br><br>${ref}${absatz(String(config.signatur || '').trim())}<br><br><span style="color:#666;font-size:9pt">${esc(String(config.ki_hinweistext || '').trim())}</span></div>`;
}

/**
 * Setzt den Entwurf zusammen.
 * @param {object|null} llmHuelle { anrede, einleitung, schluss } oder null (LLM fehlgeschlagen)
 * @returns {{ text, html, abschluss, bausteine, fallback, pruefung }}
 */
function entwurfBauen(llmHuelle, { config, felder, fehlende, name, referenz, runde }) {
	const bs = bausteine(fehlende, felder, config.textbausteine, config.sprache);
	if (!bs.length) throw new Error('Keine fehlenden Felder: keine Rückfrage nötig');
	if (Number(runde) >= 2) {
		const text = bearbeitbarerText(vorlageFolgerunde(config, name, bs.length), bs);
		return { text, html: zuHtml(text, config, referenz), abschluss: abschlussText(config), bausteine: bs, fallback: false, pruefung: [] };
	}
	const pruefung = llmHuelle ? huellePruefen(llmHuelle, config) : ['LLM-Entwurf nicht verfügbar'];
	const fallback = pruefung.length > 0;
	const huelle = ohneDoppeltenDank(fallback ? vorlage(config, name) : llmHuelle, config);
	const text = bearbeitbarerText(huelle, bs);
	return { text, html: zuHtml(text, config, referenz), abschluss: abschlussText(config), bausteine: bs, fallback, pruefung };
}

/** Erinnerungs-Entwurf: Template-Hülle, feste Bausteine der noch offenen Felder, fester Abschluss. */
function erinnerungBauen({ config, felder, fehlende, name, referenz }) {
	const bs = bausteine(fehlende, felder, config.textbausteine, config.sprache);
	if (!bs.length) throw new Error('Keine fehlenden Felder: keine Erinnerung nötig');
	const text = bearbeitbarerText(vorlageErinnerung(config, name), bs);
	return { text, html: zuHtml(text, config, referenz), abschluss: abschlussText(config), bausteine: bs, fallback: false, pruefung: [] };
}

/**
 * Prüft einen vom Mitarbeiter bearbeiteten Text. Er darf frei formulieren; abgelehnt werden nur leere oder
 * übermäßig lange Texte. Fehlende Bausteine werden als Hinweis gemeldet (der Mitarbeiter verantwortet die Änderung).
 */
function bearbeitungPruefen(text, bs) {
	const t = String(text ?? '').replace(/\r\n?/g, '\n').trim();
	if (!t) return { ok: false, grund: 'Der Text ist leer.' };
	if (t.length > 5000) return { ok: false, grund: 'Der Text ist zu lang (max. 5000 Zeichen).' };
	const norm = normalisiereLeerraum(t);
	const fehlend = (bs || []).filter((b) => !norm.includes(b.text)).map((b) => b.anzeigename);
	return { ok: true, text: t, bausteine_entfernt: fehlend };
}

/**
 * Terminbestätigung (Entwurf nach "Erledigt", EPA-16). Feste Vorlage ohne LLM; gesendet wird nur aus Outlook.
 * gewaehlt: { start_iso, ende_iso, text, ort } aus epa_kalender_termine.daten (EPA-15).
 * @returns {{ text: string, html: string }}
 */
function terminBestaetigung({ config, name, gewaehlt, zone, referenz }) {
	const n = sichererName(name);
	const g = gewaehlt || {};
	const z = zone || config.zeitzone || 'Europe/Berlin';
	let zeit = String(g.text || '');
	if (config.sprache === 'en') {
		try {
			const d = new Date(g.start_iso);
			const tag = new Intl.DateTimeFormat('en-GB', { timeZone: z, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
			const uhr = (x) => new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(x));
			zeit = `${tag}, ${uhr(g.start_iso)}–${uhr(g.ende_iso)}`;
		} catch (e) { zeit = String(g.text || ''); }
	}
	const ort = g.ort ? String(g.ort).slice(0, 200) : '';
	let t;
	if (config.sprache === 'en') {
		t = [n ? `Dear ${n},` : 'Hello,', '', 'Thank you for your request. We are pleased to confirm the following appointment:', '', zeit, ort ? `Location: ${ort}` : null, '', 'If this time no longer suits you, please let us know.'];
	} else if (config.anrede_stil === 'Du') {
		t = [n ? `Hallo ${n},` : 'Hallo,', '', 'danke für deine Anfrage. Hiermit bestätigen wir dir gern den folgenden Termin:', '', zeit, ort ? `Ort: ${ort}` : null, '', 'Falls der Termin doch nicht passt, gib uns bitte kurz Bescheid.'];
	} else {
		t = [n ? `Guten Tag ${n},` : 'Guten Tag,', '', 'vielen Dank für Ihre Anfrage. Hiermit bestätigen wir Ihnen gern den folgenden Termin:', '', zeit, ort ? `Ort: ${ort}` : null, '', 'Sollte der Termin doch nicht passen, geben Sie uns bitte kurz Bescheid.'];
	}
	const text = t.filter((x) => x !== null).join('\n');
	return { text, html: zuHtml(text, config, referenz) };
}

module.exports = { MAX, VERBOTEN, sichererName, sprachConfig, ansprechpartner, abschlussTeile, bausteine, vorlageFolgerunde, ohneDoppeltenDank, vorlage, vorlageErinnerung, erinnerungBauen, huellePruefen, bearbeitbarerText, abschlussText, REFERENZ, referenzZeile, zuHtml, entwurfBauen, bearbeitungPruefen, esc, terminBestaetigung };
