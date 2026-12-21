'use strict';
// Angebote nachfassen – eigener Ablauf, unabhängig von den Vorgängen und vom normalen Nachfassen (EPA-04).
// Ein Mitarbeiter verschickt aus Outlook ein Angebot an jemanden außerhalb der Firma. Die Postfach-Kopie meldet jede neu
// gesendete Mail an "EPA-17 Angebot erfassen". Dieses Modul entscheidet, ob die Mail ein Angebot ist und ob es das erste
// Angebot in diesem Mailverlauf ist (dann wird es gemerkt), wann nachgefasst wird (spätestens nach X Tagen) und ob der
// Empfänger inzwischen geantwortet hat.
// Es wird nie automatisch gesendet: Der Nachfass-Text ist immer ein Entwurf in Outlook (feste Vorlage, ohne KI).
// Das Modul entwurf wird als Parameter übergeben (im Code-Node eingebettet).
// Die Einstellung je Kunde (config.angebote: aktiv, tage, anzahl) prüft src/configValidator.js.

const STATUS = Object.freeze({
	OFFEN: 'offen', // gemerkt, Nachfassen steht aus
	BEANTWORTET: 'beantwortet', // Empfänger hat geantwortet: kein Nachfassen
	NACHGEFASST: 'nachgefasst', // alle Nachfass-Entwürfe angelegt
	BEENDET: 'beendet', // abgebrochen (Nachfassen ausgeschaltet)
});

const TAG_MS = 86400000;

function text(s) {
	return String(s ?? '');
}

function adresse(r) {
	return text(r && r.emailAddress && r.emailAddress.address).trim().toLowerCase();
}

function domain(a) {
	const i = text(a).lastIndexOf('@');
	return i < 0 ? '' : text(a).slice(i + 1).trim().toLowerCase();
}

/**
 * Ist die Mail ein Angebot? Feste Regeln, nachvollziehbar und ohne KI. Geprüft wird nur der neue Teil der Mail
 * (Graph uniqueBody, ohne zitierten Verlauf), der Betreff und die Namen der Anhänge.
 * Angebot = Wort "Angebot"/"offer" mit Betrag in Euro oder Angebots-Anhang, oder Betrag in Euro mit Preiswort
 * (netto, zzgl., pauschal …), oder ein Anhang, der "Angebot" heißt. Eine Rückfrage wie "Für ein Angebot benötigen
 * wir noch …" ohne Betrag und ohne Anhang ist kein Angebot.
 * @returns {{ angebot: boolean, gruende: string[] }}
 */
function istAngebot({ betreff, inhalt, anhaenge, erweitert }) {
	const t = `${text(betreff)}\n${text(inhalt)}`.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
	const namen = (anhaenge || []).map((a) => text(a && (a.name || a))).join(' ');
	if (erweitert) return istAngebotErweitert(t, text(betreff), namen);
	const wort = /\b(angebot\w*|kostenvoranschlag\w*|offer|quotation|quote)\b/i.test(t);
	const betrag = /(\d[\d.,]*\s?(€|eur\b|euro\b))|(€\s?\d)|(\b(eur|euro)\s?\d)/i.test(t);
	const preiswort = /\b(netto|brutto|zzgl\.?|zuzüglich|inkl\.?|inklusive|mwst|ust\.?|pauschal\w*|preis\w*|kosten|price|net|plus vat)\b/i.test(t);
	const anhang = /(angebot|kostenvoranschlag|offer|quot)/i.test(namen);
	const gruende = [];
	if (wort) gruende.push('Wort Angebot');
	if (betrag) gruende.push('Betrag in Euro');
	if (preiswort) gruende.push('Preisangabe');
	if (anhang) gruende.push('Angebots-Anhang');
	const angebot = (wort && (betrag || anhang)) || (betrag && preiswort) || anhang;
	return { angebot, gruende };
}

/**
 * Erweiterte Erkennung (IPS Angebotsüberwachung, mit erweitert: true). Der große Agent nutzt weiter die Regeln oben.
 * Unterschiede: "Euro-Palette"/"EUR-Palette" ist kein Betrag; Beträge wie "1.200,- €" zählen; zusammengesetzte Wörter
 * wie "Transportangebot" zählen; Rechnungen, Gutschriften, Mahnungen, Lieferscheine und Auftragsbestätigungen sind
 * kein Angebot (Wort im Betreff oder Anhang – oder im Text, wenn dort kein Angebotswort steht).
 */
function istAngebotErweitert(t, betreff, namen) {
	const wort = /(angebot|kostenvoranschlag)|\b(offer|quotation|quote)\b/i.test(t);
	const keinePalette = '(?![\\s-]*pal)';
	const betrag = new RegExp(`(\\d[\\d.,]*(?:[,.][-–]{1,2})?\\s?(€|eur\\b${keinePalette}|euro\\b${keinePalette}))|(€\\s?\\d)|(\\b(eur|euro)\\s?\\d)`, 'i').test(t);
	const preiswort = /\b(netto|brutto|zzgl\.?|zuzüglich|inkl\.?|inklusive|mwst|ust\.?|pauschal\w*|preis\w*|kosten|price|net|plus vat)\b/i.test(t);
	const anhang = /(angebot|kostenvoranschlag|offer|quot)/i.test(namen);
	const BELEG = /(rechnung|invoice|gutschrift|credit note|mahnung|zahlungserinnerung|payment reminder|lieferschein|delivery note|auftragsbestätigung|auftragsbestaetigung|order confirmation)/i;
	const beleg = BELEG.test(betreff) || BELEG.test(namen) || (!wort && !anhang && BELEG.test(t));
	const gruende = [];
	if (wort) gruende.push('Wort Angebot');
	if (betrag) gruende.push('Betrag in Euro');
	if (preiswort) gruende.push('Preisangabe');
	if (anhang) gruende.push('Angebots-Anhang');
	if (beleg) gruende.push('Rechnung/Bestätigung');
	const angebot = !beleg && Boolean((wort && (betrag || anhang)) || (betrag && preiswort) || anhang);
	return { angebot, gruende };
}

/** Mail stammt vom Agenten selbst (Rückfrage, Erinnerung, Nachfass-Entwurf …): trägt die Freigabe-Kennung. */
function istAgentenMail(mail, propId) {
	const props = (mail && mail.singleValueExtendedProperties) || [];
	return props.some((p) => p && String(p.id || '').toLowerCase() === String(propId || '').toLowerCase() && text(p.value).trim() !== '');
}

/**
 * Empfänger außerhalb der eigenen Firma (andere Domain als das Postfach), getrennt nach An und Cc, ohne Doppelte.
 * @returns {{ an: {adresse,name}[], cc: {adresse,name}[] }}
 */
function externeEmpfaenger(mail, postfach) {
	const eigen = domain(postfach);
	const gesehen = new Set();
	const liste = (rs) => (rs || []).map((r) => ({ adresse: adresse(r), name: text(r && r.emailAddress && r.emailAddress.name).trim() }))
		.filter((r) => r.adresse && r.adresse.includes('@') && domain(r.adresse) !== eigen && !gesehen.has(r.adresse) && gesehen.add(r.adresse));
	const an = liste(mail && mail.toRecipients);
	const cc = liste(mail && mail.ccRecipients);
	return { an, cc };
}

function luxon() {
	// eslint-disable-next-line no-undef
	if (typeof DateTime !== 'undefined' && DateTime && typeof DateTime.fromISO === 'function') return DateTime;
	return require('luxon').DateTime;
}

/**
 * Spätestens `tage` Kalendertage nach `start` (auch über das Wochenende). Fällt der Zeitpunkt außerhalb der
 * Tageszeit von geschaeftszeiten (von–bis, Zeitzone des Kunden), wird er vorgezogen: nach "bis" auf "bis" desselben
 * Tages, vor "von" auf "bis" des Vortags. So kommt der Entwurf nie nachts und nie später als nach `tage` Tagen.
 */
function faelligAm(start, tage, cfg) {
	const c = cfg || {};
	const g = c.geschaeftszeiten || {};
	const uhr = (s, d) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text(s)); return m ? { hour: Number(m[1]), minute: Number(m[2]) } : d; };
	const von = uhr(g.von, { hour: 8, minute: 0 });
	const bis = uhr(g.bis, { hour: 17, minute: 0 });
	const DT = luxon();
	const s = new Date(start);
	if (!Number.isFinite(s.getTime())) throw new Error(`Ungültiger Zeitpunkt "${start}"`);
	let t = DT.fromJSDate(new Date(s.getTime() + Number(tage) * TAG_MS)).setZone(c.zeitzone || 'Europe/Berlin');
	const minuten = t.hour * 60 + t.minute;
	if (minuten > bis.hour * 60 + bis.minute) t = t.set({ ...bis, second: 0, millisecond: 0 });
	else if (minuten < von.hour * 60 + von.minute) t = t.minus({ days: 1 }).set({ ...bis, second: 0, millisecond: 0 });
	return new Date(t.toMillis()).toISOString();
}

/**
 * Soll die gesendete Mail als Angebot gemerkt werden?
 * @param p.angebote   config.angebote (oder null)
 * @param p.postfach   Adresse des eigenen Postfachs (bestimmt, wer "extern" ist)
 * @param p.mail       Graph-Mail (toRecipients, ccRecipients, uniqueBody, subject, sentDateTime, internetMessageId, conversationId, singleValueExtendedProperties)
 * @param p.anhaenge   Liste der Anhänge (name)
 * @param p.vorhandene schon gemerkte Angebote in diesem Mailverlauf
 * @returns {{ erfassen: boolean, grund: string, gruende?: string[], empfaenger?: object }}
 */
function erfassungPruefen({ angebote, postfach, mail, anhaenge, vorhandene, propId, erweitert }) {
	const nein = (grund, extra = {}) => ({ erfassen: false, grund, ...extra });
	if (!angebote) return nein('aus');
	if (!mail || !mail.conversationId) return nein('keine_mail');
	if (mail.isDraft === true) return nein('entwurf');
	if (istAgentenMail(mail, propId)) return nein('vom_agenten');
	const empfaenger = externeEmpfaenger(mail, postfach);
	if (!empfaenger.an.length && !empfaenger.cc.length) return nein('kein_externer_empfaenger');
	if ((vorhandene || []).length) return nein('schon_erfasst');
	const a = istAngebot({ betreff: mail.subject, inhalt: (mail.uniqueBody && mail.uniqueBody.content) || (mail.body && mail.body.content) || '', anhaenge, erweitert: erweitert === true });
	if (!a.angebot) return nein('kein_angebot', { gruende: a.gruende });
	return { erfassen: true, grund: 'angebot', gruende: a.gruende, empfaenger };
}

/**
 * Hat jemand nach `seit` geantwortet? messages: Graph-Mails (from, receivedDateTime, isDraft) aus dem Mailverlauf und
 * von den Empfängern des Angebots. Jede eingegangene Mail, die nicht vom eigenen Postfach kommt, zählt als Antwort.
 */
function antwortErhalten(messages, postfach, seit) {
	const eigen = text(postfach).trim().toLowerCase();
	const grenze = new Date(seit).getTime();
	return (messages || []).some((m) => {
		if (!m || m.isDraft === true) return false;
		const von = adresse(m.from);
		const t = new Date(m.receivedDateTime).getTime();
		return von && von !== eigen && Number.isFinite(t) && t > grenze;
	});
}

// ---------------------------------------------------------------- Verlauf auswerten (nur IPS Angebotsüberwachung)
const AUTO_BETREFF = /(automatische antwort|automatic reply|auto[- ]?reply|autoreply|abwesenheitsnotiz|abwesenheit|out of (the )?office|réponse automatique|risposta automatica|respuesta automática)/i;
const AUTO_TEXT = /(diese nachricht wurde automatisch|automatisch erstellt|automatisch generiert|automatische (antwort|benachrichtigung)|this is an automat|automatic(ally)? (reply|generated)|auto-?reply)/i;
const NDR_ABSENDER = /^(postmaster|mailer-daemon|microsoftexchange[0-9a-f]*)@/i;
const NDR_BETREFF = /^(unzustellbar|nicht zustellbar|undeliverable|undelivered mail|delivery status notification \(failure\)|mail delivery failed|delivery has failed|returned mail|failure notice)/i;
const MIN_ABSTAND_MS = 2 * 60000; // das Angebot selbst (gleiche Sekunde) nicht als eigene Nachfass-Mail zählen

/** Automatische Antwort (Abwesenheitsnotiz o. Ä.)? Betreff oder eindeutiger Hinweis im Textanfang. */
function istAutoAntwort(m) {
	const betreff = text(m && m.subject).replace(/^((aw|re|wg|fw|fwd)\s*:\s*)+/i, '');
	return AUTO_BETREFF.test(betreff) || AUTO_TEXT.test(text(m && m.bodyPreview));
}

/** Unzustellbar-Meldung (NDR) des Mailservers? */
function istUnzustellbar(m) {
	return NDR_ABSENDER.test(adresse(m && m.from)) || NDR_BETREFF.test(text(m && m.subject).trim());
}

/**
 * Wertet die Mails aus Verlauf und Empfänger-Suche aus (IPS Angebotsüberwachung).
 * - antwort: eine echte Mail von außerhalb der Firma nach dem Angebot (keine Abwesenheitsnotiz, keine Unzustellbar-Meldung,
 *   keine Mail eines Kollegen, kein Entwurf).
 * - unzustellbar: eine Unzustellbar-Meldung nach dem Angebot.
 * - letzteEigene: Zeitpunkt der letzten Mail aus der eigenen Firma an jemanden außerhalb nach dem Angebot
 *   (ein Mitarbeiter hat schon selbst nachgefasst) oder null.
 * Eigene Firma = Domain des Postfachs; Exchange-interne Absender ohne @ gehören auch dazu.
 */
function verlaufAuswerten({ messages, postfach, seit }) {
	const eigen = domain(postfach);
	const grenze = new Date(seit).getTime();
	const r = { antwort: false, unzustellbar: false, letzteEigene: null };
	if (!Number.isFinite(grenze)) return r;
	let letzte = null;
	for (const m of messages || []) {
		if (!m || m.isDraft === true) continue;
		const t = new Date(m.receivedDateTime || m.sentDateTime).getTime();
		if (!Number.isFinite(t) || t <= grenze) continue;
		const von = adresse(m.from);
		const intern = !von.includes('@') || domain(von) === eigen;
		if (istUnzustellbar(m)) { r.unzustellbar = true; continue; }
		if (intern) {
			const nachAussen = [...(m.toRecipients || []), ...(m.ccRecipients || [])].some((x) => { const a = adresse(x); return a.includes('@') && domain(a) !== eigen; });
			if (nachAussen && t > grenze + MIN_ABSTAND_MS && (letzte === null || t > letzte)) letzte = t;
			continue;
		}
		if (istAutoAntwort(m)) continue;
		r.antwort = true;
	}
	r.letzteEigene = letzte === null ? null : new Date(letzte).toISOString();
	return r;
}

/**
 * Die neueste echte Kundenantwort auf das Angebot (gleiche Regeln wie verlaufAuswerten: von außerhalb der Firma,
 * nach dem Angebot, kein Entwurf, keine Abwesenheitsnotiz, keine Unzustellbar-Meldung) – für den Bestätigungs-Entwurf.
 * @returns {{ id: string, adresse: string, name: string, zeit: string, categories: string[] }|null} null, wenn keine Antwort mit Graph-ID da ist
 */
function kundenAntwort({ messages, postfach, seit }) {
	const eigen = domain(postfach);
	const grenze = new Date(seit).getTime();
	if (!Number.isFinite(grenze)) return null;
	let beste = null;
	for (const m of messages || []) {
		if (!m || m.isDraft === true || !text(m.id).trim()) continue;
		const t = new Date(m.receivedDateTime || m.sentDateTime).getTime();
		if (!Number.isFinite(t) || t <= grenze) continue;
		const von = adresse(m.from);
		if (!von.includes('@') || domain(von) === eigen) continue;
		if (istUnzustellbar(m) || istAutoAntwort(m)) continue;
		if (!beste || t > beste.t) beste = { t, id: text(m.id).trim(), adresse: von, name: text(m.from && m.from.emailAddress && m.from.emailAddress.name).trim(), categories: Array.isArray(m.categories) ? m.categories.map(text) : [] };
	}
	return beste ? { id: beste.id, adresse: beste.adresse, name: beste.name, zeit: new Date(beste.t).toISOString(), categories: beste.categories } : null;
}

/**
 * Bestätigungs-Entwurf auf die Kundenantwort zum Angebot: Dank, Nachricht erhalten, man meldet sich.
 * Keine Zusagen zu Preis oder Termin – der Mitarbeiter ergänzt vor dem Senden.
 */
function bestaetigungText({ config, name, gesendet_am, zone, entwurf }) {
	const n = entwurf.sichererName(name);
	const z = zone || config.zeitzone || 'Europe/Berlin';
	const datum = datumText(gesendet_am, z, config.sprache);
	let t;
	if (config.sprache === 'en') {
		t = [n ? `Dear ${n},` : 'Hello,', '',
			`thank you for your reply to our offer${datum ? ` of ${datum}` : ''}. We have received your message and will get back to you shortly.`];
	} else if (config.anrede_stil === 'Du') {
		t = [n ? `Hallo ${n},` : 'Hallo,', '',
			`vielen Dank für deine Rückmeldung zu unserem Angebot${datum ? ` vom ${datum}` : ''}. Wir haben deine Nachricht erhalten und melden uns zeitnah bei dir.`];
	} else {
		t = [n ? `Guten Tag ${n},` : 'Guten Tag,', '',
			`vielen Dank für Ihre Rückmeldung zu unserem Angebot${datum ? ` vom ${datum}` : ''}. Wir haben Ihre Nachricht erhalten und melden uns zeitnah bei Ihnen.`];
	}
	const txt = t.join('\n');
	return { text: txt, html: entwurf.zuHtml(txt, config, '') };
}

/** Teams-Karte „Angebot nicht zugestellt“ (IPS Angebotsüberwachung). */
function unzustellbarKarte({ zeile, zone }) {
	const z = zeile || {};
	const tz = zone || 'Europe/Berlin';
	const e = empfaengerLesen(z);
	const wer = [...e.an, ...e.cc].map((r) => (r.name && r.name.toLowerCase() !== r.adresse ? `${r.name} ${r.adresse}` : r.adresse)).join(', ');
	const g = new Date(z.gesendet_am);
	const ok = Number.isFinite(g.getTime());
	const datum = ok ? new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(g) : '–';
	const uhr = ok ? new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(g) : '–';
	const zeilen = [
		`Das Angebot vom ${datum} um ${uhr} Uhr konnte nicht zugestellt werden.`,
		`Empfänger: ${wer || '–'}`,
		z.betreff ? `Betreff: ${z.betreff}` : null,
		'Bitte die Adresse prüfen und das Angebot erneut senden. Für dieses Angebot wird nicht nachgefasst.',
	].filter((x) => x !== null);
	return {
		type: 'AdaptiveCard',
		$schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
		version: '1.4',
		body: [
			{ type: 'TextBlock', text: 'Angebot nicht zugestellt', weight: 'bolder', size: 'medium', color: 'attention', wrap: true },
			...zeilen.map((t) => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Medium' })),
		],
	};
}

/** Datum für den Mailtext ("14.12.2026" bzw. "14 December 2026"). */
function datumText(iso, zone, sprache) {
	const d = new Date(iso);
	if (!Number.isFinite(d.getTime())) return '';
	if (sprache === 'en') return new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
	return new Intl.DateTimeFormat('de-DE', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

/**
 * Nachfass-Text (feste Vorlage, Sie/Du/Englisch), mit Signatur und KI-Hinweis über entwurf.zuHtml.
 * zusatz (optional, nur IPS): eigener Absatz nach dem Hauptsatz, z. B. zur Gültigkeit des Angebots.
 * @returns {{ text: string, html: string }}
 */
function nachfassText({ config, name, gesendet_am, zone, referenz, nr, entwurf, zusatz }) {
	const n = entwurf.sichererName(name);
	const z = zone || config.zeitzone || 'Europe/Berlin';
	const datum = datumText(gesendet_am, z, config.sprache);
	const wieder = Number(nr) > 1;
	let t;
	if (config.sprache === 'en') {
		t = [n ? `Dear ${n},` : 'Hello,', '',
			wieder
				? `we are following up once more on our offer${datum ? ` of ${datum}` : ''}. Is it still of interest to you, or can we help with anything?`
				: `we wanted to briefly check whether you received our offer${datum ? ` of ${datum}` : ''}. Do you have any questions, or is there anything else we can do for you?`,
			'', 'We look forward to hearing from you.'];
	} else if (config.anrede_stil === 'Du') {
		t = [n ? `Hallo ${n},` : 'Hallo,', '',
			wieder
				? `wir melden uns noch einmal wegen unseres Angebots${datum ? ` vom ${datum}` : ''}. Ist es für dich noch interessant, oder können wir dir weiterhelfen?`
				: `wir wollten kurz nachfragen, ob du unser Angebot${datum ? ` vom ${datum}` : ''} erhalten hast. Hast du noch Fragen dazu, oder können wir noch etwas für dich tun?`,
			'', 'Wir freuen uns auf deine Rückmeldung.'];
	} else {
		t = [n ? `Guten Tag ${n},` : 'Guten Tag,', '',
			wieder
				? `wir melden uns noch einmal wegen unseres Angebots${datum ? ` vom ${datum}` : ''}. Ist es für Sie noch interessant, oder können wir Ihnen weiterhelfen?`
				: `wir wollten kurz nachfragen, ob Sie unser Angebot${datum ? ` vom ${datum}` : ''} erhalten haben. Haben Sie noch Fragen dazu, oder können wir noch etwas für Sie tun?`,
			'', 'Wir freuen uns auf Ihre Rückmeldung.'];
	}
	if (text(zusatz).trim()) t.splice(3, 0, '', text(zusatz).trim());
	const txt = t.join('\n');
	return { text: txt, html: entwurf.zuHtml(txt, config, referenz) };
}

function esc(s) {
	return text(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Gespeicherte Empfänger einer Zeile lesen ({ an, cc } als JSON-Text). */
function empfaengerLesen(zeile) {
	try {
		const e = JSON.parse(text(zeile && zeile.empfaenger) || '{}');
		const l = (x) => (Array.isArray(x) ? x.map((r) => ({ adresse: text(r && r.adresse).trim().toLowerCase(), name: text(r && r.name).trim() })).filter((r) => r.adresse.includes('@')) : []);
		return { an: l(e.an), cc: l(e.cc) };
	} catch (e) {
		return { an: [], cc: [] };
	}
}

/** Teams-Meldung zum angelegten Nachfass-Entwurf (Kanal "2 Rückfragen", Anlass angebot_nachfassen). */
function karteHtml({ zeile, zone, tage, nr, anzahl, entwurf_link, entwurf_ok }) {
	const z = zeile || {};
	const e = empfaengerLesen(z);
	const wer = [...e.an, ...e.cc].map((r) => (r.name && r.name.toLowerCase() !== r.adresse ? `${esc(r.name)} &lt;${esc(r.adresse)}&gt;` : esc(r.adresse))).join(', ');
	const datum = datumText(z.gesendet_am, zone || 'Europe/Berlin', 'de');
	const teile = [
		'<b>Angebot unbeantwortet – Nachfassen</b>',
		'',
		`Empfänger: ${wer || '–'}`,
		z.betreff ? `<b>Betreff: ${esc(z.betreff)}</b>` : null,
		`Angebot verschickt am ${esc(datum)} – seit ${Number(tage)} Tag${Number(tage) === 1 ? '' : 'en'} keine Antwort.${Number(anzahl) > 1 ? ` (Nachfassen ${Number(nr)} von ${Number(anzahl)})` : ''}`,
		'',
		entwurf_ok
			? 'Ein Nachfass-Entwurf liegt in Outlook im Mailverlauf (Ordner „Entwürfe“). Bitte prüfen und selbst senden – ohne Senden geht nichts raus.'
			: '⚠️ Der Nachfass-Entwurf konnte nicht angelegt werden. Bitte selbst beim Empfänger nachfragen.',
	];
	let html = teile.filter((x) => x !== null).join('<br>');
	if (entwurf_ok && /^https:\/\//.test(text(entwurf_link))) html += `<br><br><a href="${esc(entwurf_link)}">Entwurf in Outlook öffnen</a>`;
	return html;
}

/**
 * Teams-Karte der IPS Angebotsüberwachung (Einzel-Workflow) als Adaptive Card, Aufbau nach Tims Vorgabe:
 * Titel „Angebot unbeantwortet - Follow Up bereit zum Verschicken“ in Grün, dann Versand, Empfänger, Hinweis.
 * Knöpfe direkt zum Entwurf: Outlook-App (Handy, ms-outlook-Link) und Outlook am PC (Deeplink von Outlook im Web,
 * öffnet im neuen Outlook bzw. der installierten Outlook-App, sonst im Browser). Beide Linkformate sind von
 * Microsoft nicht offiziell dokumentiert. Tage = tatsächlich vergangene Tage seit dem Versand (gerundet, mindestens 1).
 */
function followUpKarte({ zeile, zone, jetzt, entwurf_id }) {
	const z = zeile || {};
	const tz = zone || 'Europe/Berlin';
	const e = empfaengerLesen(z);
	const wer = [...e.an, ...e.cc].map((r) => (r.name && r.name.toLowerCase() !== r.adresse ? `${r.name} ${r.adresse}` : r.adresse)).join(', ');
	const g = new Date(z.gesendet_am);
	const ok = Number.isFinite(g.getTime());
	const datum = ok ? new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(g) : '–';
	const uhr = ok ? new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(g) : '–';
	const tage = ok ? Math.max(1, Math.round((new Date(jetzt || Date.now()).getTime() - g.getTime()) / TAG_MS)) : 1;
	const titel = 'Angebot unbeantwortet - Follow Up bereit zum Verschicken';
	const zeilen = [
		`Das Angebot wurde am ${datum} um ${uhr} Uhr verschickt und ist seit ${tage} Tag${tage === 1 ? '' : 'en'} unbeantwortet.`,
		`Empfänger: ${wer || '–'}`,
		'Der Follow Up Entwurf liegt bereit zum Bearbeiten und Versenden im Mailverlauf.',
	];
	const karte = {
		type: 'AdaptiveCard',
		$schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
		version: '1.4',
		body: [
			{ type: 'TextBlock', text: titel, weight: 'bolder', size: 'medium', color: 'good', wrap: true },
			...zeilen.map((t) => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Medium' })),
		],
	};
	const id = text(entwurf_id);
	if (/^[A-Za-z0-9+/=_-]{20,400}$/.test(id)) {
		const enc = encodeURIComponent(id);
		karte.actions = [
			{ type: 'Action.OpenUrl', title: 'In Outlook-App öffnen (Handy)', url: `ms-outlook://emails/message/open?restID=${enc}`, style: 'positive' },
			{ type: 'Action.OpenUrl', title: 'In Outlook öffnen (PC)', url: `https://outlook.office.com/mail/deeplink/read/${enc}?ItemID=${enc}&exvsurl=1` },
		];
	}
	const html = [`<b>${esc(titel)}</b>`, '', ...zeilen.map(esc)].join('<br>');
	return { karte, html };
}

/** Zeile für epa_angebote beim Erfassen. Gespeichert werden Kennungen, Zeiten, Empfänger und Betreff – kein Mailtext. */
function neueZeile({ kunde_id, mail, empfaenger, angebote, cfg, angebot_id }) {
	const gesendet = new Date(mail.sentDateTime || mail.receivedDateTime || Date.now()).toISOString();
	return {
		angebot_id,
		kunde_id,
		vorgangs_id: '',
		conversation_id: mail.conversationId,
		angebot_message_id: mail.internetMessageId || '',
		empfaenger: JSON.stringify({ an: empfaenger.an, cc: empfaenger.cc }),
		betreff: text(mail.subject).slice(0, 200),
		gesendet_am: gesendet,
		faellig_am: faelligAm(gesendet, angebote.tage, cfg),
		nachfass_nr: 0,
		status: STATUS.OFFEN,
		entwurf_id: '',
		grund: '',
	};
}

/**
 * Was passiert mit einem fälligen Angebot? (SW Angebot nachfassen)
 * @returns {{ weg: 'beantwortet'|'nachfassen'|'beenden'|'warten', grund: string }}
 */
function entscheiden({ zeile, angebote, jetzt, beantwortet }) {
	if (!zeile || zeile.status !== STATUS.OFFEN) return { weg: 'beenden', grund: 'nicht_offen' };
	if (!angebote) return { weg: 'beenden', grund: 'aus' };
	if (beantwortet) return { weg: 'beantwortet', grund: 'antwort' };
	if (new Date(zeile.faellig_am).getTime() > new Date(jetzt).getTime()) return { weg: 'warten', grund: 'nicht_faellig' };
	return { weg: 'nachfassen', grund: 'faellig' };
}

/** Änderung an der Zeile nach dem Nachfassen. Weitere Runde nur, solange anzahl nicht erreicht ist. */
function nachNachfassen({ zeile, angebote, cfg, jetzt, entwurf_id, aufbewahrung_tage }) {
	const nr = Number(zeile.nachfass_nr || 0) + 1;
	const weiter = nr < angebote.anzahl;
	const z = { nachfass_nr: nr, entwurf_id: entwurf_id || '', status: weiter ? STATUS.OFFEN : STATUS.NACHGEFASST };
	if (weiter) z.faellig_am = faelligAm(jetzt, angebote.tage, cfg);
	else Object.assign(z, abschluss(jetzt, aufbewahrung_tage));
	return z;
}

/** Abschlussfelder: erledigt_am und loeschen_ab (nach der Aufbewahrungsfrist des Kunden, sonst 30 Tage). */
function abschluss(jetzt, aufbewahrung_tage) {
	const tage = Number.isFinite(Number(aufbewahrung_tage)) && Number(aufbewahrung_tage) > 0 ? Number(aufbewahrung_tage) : 30;
	const j = new Date(jetzt);
	return { erledigt_am: j.toISOString(), loeschen_ab: new Date(j.getTime() + tage * TAG_MS).toISOString() };
}

module.exports = { STATUS, istAngebot, istAgentenMail, externeEmpfaenger, faelligAm, erfassungPruefen, antwortErhalten, istAutoAntwort, istUnzustellbar, verlaufAuswerten, kundenAntwort, bestaetigungText, unzustellbarKarte, datumText, nachfassText, empfaengerLesen, karteHtml, followUpKarte, neueZeile, entscheiden, nachNachfassen, abschluss };
