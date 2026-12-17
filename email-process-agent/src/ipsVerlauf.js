'use strict';
// IPS Angebotsüberwachung: Antworten auf ein Angebot auch außerhalb des Outlook-Mailverlaufs finden.
// Drei zusätzliche Quellen neben dem Mailverlauf (conversationId) und Mails der Empfänger:
// - Kopfzeile: Mails, deren In-Reply-To (PR_IN_REPLY_TO_ID) auf die Message-ID des Angebots zeigt. Das hält auch,
//   wenn der Kunde den Betreff ändert oder sein Mailsystem einen neuen Verlauf beginnt.
// - Betreff: Suche nach Angebotsnummer bzw. Kern-Betreff; gezählt wird ein Treffer nur, wenn der Betreff passt UND die
//   Mail von einem Empfänger oder aus dessen Firmen-Domain kommt (keine Freemail-Domains).
// Reine Funktionen, keine Abhängigkeiten. Mailinhalte werden nicht gespeichert.

function text(s) {
	return String(s ?? '');
}

// Antwort-/Weiterleitungs-Präfixe (de, en, nordisch, nl, fr, it, es) und Markierungen wie [EXT] / [Extern].
const PRAEFIX = /^\s*(?:(?:aw|re|wg|wtr|fw|fwd|sv|vs|vb|antw|antwort|r|tr|rif|ref|res|enc|doorst|odp|vl)\s*(?:\[\d+\]|\(\d+\))?\s*[:：]\s*|\[(?:ext|extern|externe?|external|externe mail|external email|caution|warnung|spam\??)\]\s*|\*{1,3}\s*(?:ext|extern|external|spam)\s*\*{1,3}\s*)/i;

/** Betreff ohne AW:/RE:/WG:/[EXT] …, klein, ohne Satzzeichen. "AW: [EXT] Angebot Nr. 4711 – Halle 3" → "angebot nr 4711 halle 3" */
function betreffKern(betreff) {
	let s = text(betreff).normalize('NFC');
	for (let i = 0; i < 20; i++) {
		const neu = s.replace(PRAEFIX, '');
		if (neu === s) break;
		s = neu;
	}
	return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Nummern mit mindestens 4 Ziffern (Angebots-/Projektnummern), ohne Jahreszahlen 1900–2099. */
function nummern(betreff) {
	const kern = betreffKern(betreff);
	const l = kern.match(/\d{4,}/g) || [];
	return [...new Set(l.filter((n) => !(n.length === 4 && /^(19|20)\d\d$/.test(n))))];
}

// Allgemeine Wörter, die als Suchbegriff fast jede Mail treffen.
const ALLGEMEIN = new Set(['angebot', 'angebote', 'angebots', 'unser', 'unsere', 'unseres', 'ihr', 'ihre', 'ihres', 'anfrage', 'offer', 'quote', 'quotation', 'proposal', 'your', 'our', 'preis', 'preise', 'kosten', 'nachfrage', 'betreff', 'subject', 'nummer', 'number']);

/** Passen zwei Betreffs zusammen? Gleicher Kern, einer enthält den anderen (genug Inhalt) oder gemeinsame Nummer. */
function betreffPasst(a, b) {
	const ka = betreffKern(a);
	const kb = betreffKern(b);
	if (!ka || !kb) return false;
	if (ka === kb) return true;
	const [kurz, lang] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
	// Teil-Übereinstimmung nur bei genug Inhalt: mind. 10 Zeichen, 2 Wörter, davon eins aussagekräftig (kein "Angebot", keine Jahreszahl).
	const woerter = kurz.split(' ');
	const aussagekraeftig = woerter.some((w) => w.length >= 3 && !ALLGEMEIN.has(w) && !/^(19|20)\d\d$/.test(w));
	if (kurz.length >= 10 && woerter.length >= 2 && aussagekraeftig && (` ${lang} `).includes(` ${kurz} `)) return true;
	const na = nummern(a);
	return na.length > 0 && nummern(b).some((n) => na.includes(n));
}

/**
 * Suchbegriff für die Betreff-Suche (Graph $search="subject:…"): längste Nummer, sonst das längste aussagekräftige
 * Wort (mind. 4 Zeichen), sonst das längste Wort. Nur Buchstaben/Ziffern. null = nichts Brauchbares.
 */
function suchbegriff(betreff) {
	const n = nummern(betreff).sort((x, y) => y.length - x.length)[0];
	if (n) return n;
	const woerter = betreffKern(betreff).split(' ').filter((w) => w.length >= 4 && !/^\d+$/.test(w));
	if (!woerter.length) return null;
	const gut = woerter.filter((w) => !ALLGEMEIN.has(w));
	return (gut.length ? gut : woerter).sort((x, y) => y.length - x.length)[0];
}

/** OData-Filter: Mails, deren In-Reply-To-Kopfzeile auf die Message-ID des Angebots zeigt. */
function kopfzeilenFilter(messageId) {
	const id = text(messageId).trim();
	if (!id) return null;
	return `singleValueExtendedProperties/any(ep: ep/id eq 'String 0x1042' and ep/value eq '${id.replace(/'/g, "''")}')`;
}

// Domains, bei denen "gleiche Domain" nichts über die Firma aussagt.
const FREEMAIL = new Set([
	'gmail.com', 'googlemail.com', 'gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch', 'web.de', 't-online.de', 'outlook.com', 'outlook.de', 'hotmail.com', 'hotmail.de',
	'live.com', 'live.de', 'msn.com', 'yahoo.com', 'yahoo.de', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'aol.de', 'freenet.de', 'posteo.de', 'posteo.net',
	'mailbox.org', 'proton.me', 'protonmail.com', 'arcor.de', 'online.de', 'vodafone.de', 'kabelmail.de', 'email.de', 'mail.de', 'gmx.com', 'yandex.com', 'mail.com',
]);

function adresse(x) {
	const a = x && (x.emailAddress ? x.emailAddress.address : x.address !== undefined ? x.address : x.adresse);
	return text(a).trim().toLowerCase();
}

function domain(a) {
	const i = text(a).lastIndexOf('@');
	return i < 0 ? '' : text(a).slice(i + 1).toLowerCase();
}

/**
 * Ordnet die zusätzlichen Treffer dem Angebot zu.
 * @param p.betreff     Betreff des Angebots
 * @param p.empfaenger  Adressen der Angebots-Empfänger (Strings)
 * @param p.postfach    eigenes Postfach (bestimmt "intern")
 * @param p.kopfzeile   Graph-Mails aus der In-Reply-To-Abfrage (alle zählen: sie antworten nachweislich auf das Angebot)
 * @param p.betreffSuche Graph-Mails aus der Betreff-Suche (nur passende, s. o.)
 * @returns {{ kopfzeile: object[], betreff: object[] }} die zu wertenden Mails je Quelle
 */
function treffer({ betreff, empfaenger, postfach, kopfzeile, betreffSuche }) {
	const eigen = domain(postfach);
	const adressen = new Set((empfaenger || []).map((a) => text(a).trim().toLowerCase()).filter((a) => a.includes('@')));
	const domains = new Set([...adressen].map(domain).filter((d) => d && d !== eigen && !FREEMAIL.has(d)));
	const k = (kopfzeile || []).filter((m) => m && typeof m === 'object');
	const b = (betreffSuche || []).filter((m) => {
		if (!m || typeof m !== 'object' || !betreffPasst(betreff, m.subject)) return false;
		const von = adresse(m.from);
		if (!von.includes('@')) return false;
		if (domain(von) === eigen) {
			// Eigene Mail mit passendem Betreff zählt nur, wenn sie an einen Angebots-Empfänger ging (selbst nachgefasst).
			return [...(m.toRecipients || []), ...(m.ccRecipients || [])].some((x) => adressen.has(adresse(x)));
		}
		return adressen.has(von) || domains.has(domain(von));
	});
	return { kopfzeile: k, betreff: b };
}

/**
 * Alle Quellen zusammen (ohne doppelte Mails) und woran die Antwort erkannt wurde.
 * @param p.quellen { verlauf, kopfzeile, empfaenger, betreff } je eine Liste von Graph-Mails
 * @param p.auswerten (messages) => { antwort } (angebote.verlaufAuswerten mit postfach/seit)
 * @returns {{ messages: object[], antwort_ueber: ''|'verlauf'|'kopfzeile'|'empfaenger'|'betreff' }}
 */
function zusammenfuehren({ quellen, auswerten }) {
	const q = quellen || {};
	const reihenfolge = ['verlauf', 'kopfzeile', 'empfaenger', 'betreff'];
	const gesehen = new Set();
	const messages = [];
	for (const name of reihenfolge) {
		for (const m of q[name] || []) {
			if (!m || typeof m !== 'object') continue;
			const schluessel = m.id || `${text(m.receivedDateTime || m.sentDateTime)}|${adresse(m.from)}|${text(m.subject)}`;
			if (gesehen.has(schluessel)) continue;
			gesehen.add(schluessel);
			messages.push(m);
		}
	}
	let antwort_ueber = '';
	if (typeof auswerten === 'function') {
		for (const name of reihenfolge) {
			if ((q[name] || []).length && auswerten(q[name]).antwort) { antwort_ueber = name; break; }
		}
	}
	return { messages, antwort_ueber };
}

module.exports = { betreffKern, nummern, betreffPasst, suchbegriff, kopfzeilenFilter, treffer, zusammenfuehren, FREEMAIL };
