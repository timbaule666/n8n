'use strict';
// Angebote nachfassen. Ein Mitarbeiter schickt das Angebot als Antwort auf die Anfrage; die Postfach-Kopie meldet jede
// neu gesendete Mail an "EPA-17 Angebot erfassen". Dieses Modul entscheidet, ob es das erste Angebot zu einem Vorgang
// ist (dann wird es gemerkt), wann nachgefasst wird und ob der Kunde inzwischen geantwortet hat.
// Es wird nie automatisch gesendet: Der Nachfass-Text ist immer ein Entwurf in Outlook (feste Vorlage, ohne KI).
// Module fristen und entwurf werden als Parameter übergeben (im Code-Node eingebettet).
// Die Einstellung je Kunde (config.angebote: aktiv, vorgangstyp, tage, anzahl) prüft src/configValidator.js.

const STATUS = Object.freeze({
	OFFEN: 'offen', // gemerkt, Nachfassen steht aus
	BEANTWORTET: 'beantwortet', // Kunde hat geantwortet: kein Nachfassen
	NACHGEFASST: 'nachgefasst', // alle Nachfass-Entwürfe angelegt
	BEENDET: 'beendet', // abgebrochen (Kunde/Config weg, Fehler)
});

function text(s) {
	return String(s ?? '');
}

function adresse(r) {
	return text(r && r.emailAddress && r.emailAddress.address).trim().toLowerCase();
}

/**
 * Ist die Mail ein Angebot? Feste Regeln, nachvollziehbar und ohne KI. Geprüft wird nur der neue Teil der Mail
 * (Graph uniqueBody, ohne zitierten Verlauf), der Betreff und die Namen der Anhänge.
 * Angebot = Wort "Angebot"/"offer" mit Betrag in Euro oder Angebots-Anhang, oder Betrag in Euro mit Preiswort
 * (netto, zzgl., pauschal …), oder ein Anhang, der "Angebot" heißt. Eine Rückfrage wie "Für ein Angebot benötigen
 * wir noch …" ohne Betrag und ohne Anhang ist kein Angebot.
 * @returns {{ angebot: boolean, gruende: string[] }}
 */
function istAngebot({ betreff, inhalt, anhaenge }) {
	const t = `${text(betreff)}\n${text(inhalt)}`.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
	const namen = (anhaenge || []).map((a) => text(a && (a.name || a))).join(' ');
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

/** Mail stammt vom Agenten selbst (Rückfrage, Erinnerung, Terminbestätigung): trägt die Freigabe-Kennung. */
function istAgentenMail(mail, propId) {
	const props = (mail && mail.singleValueExtendedProperties) || [];
	return props.some((p) => p && String(p.id || '').toLowerCase() === String(propId || '').toLowerCase() && text(p.value).trim() !== '');
}

/** N Geschäftstage nach `start` (gleiche Uhrzeit, innerhalb der Geschäftszeit des Kunden). */
function faelligAm(start, tage, cfg, fristen) {
	const z = fristen.zeitConfig(cfg);
	const stundenProTag = (z.bis.hour * 60 + z.bis.minute - z.von.hour * 60 - z.von.minute) / 60;
	return new Date(fristen.berechneFrist(start, tage * stundenProTag, { ...cfg, frist_nur_geschaeftszeit: true })).toISOString();
}

/**
 * Soll die gesendete Mail als Angebot gemerkt werden?
 * @param p.angebote   config.angebote (oder null)
 * @param p.vorgang    Vorgang aus epa_vorgaenge mit derselben conversation_id (oder null)
 * @param p.mail       Graph-Mail (toRecipients, ccRecipients, uniqueBody, subject, sentDateTime, internetMessageId, singleValueExtendedProperties)
 * @param p.anhaenge   Liste der Anhänge (name)
 * @param p.vorhandene schon gemerkte Angebote zu diesem Vorgang
 * @returns {{ erfassen: boolean, grund: string, gruende?: string[] }}
 */
function erfassungPruefen({ angebote, vorgang, mail, anhaenge, vorhandene, propId }) {
	const nein = (grund, extra = {}) => ({ erfassen: false, grund, ...extra });
	if (!angebote) return nein('aus');
	if (!mail || !mail.conversationId) return nein('keine_mail');
	if (mail.isDraft === true) return nein('entwurf');
	if (istAgentenMail(mail, propId)) return nein('vom_agenten');
	if (!vorgang) return nein('kein_vorgang');
	if (vorgang.vorgangstyp !== angebote.vorgangstyp) return nein('andere_art');
	if ((vorhandene || []).length) return nein('schon_erfasst');
	const kunde = text(vorgang.absender_adresse).trim().toLowerCase();
	const an = [...(mail.toRecipients || []), ...(mail.ccRecipients || [])].map(adresse);
	if (!kunde || !an.includes(kunde)) return nein('anderer_empfaenger');
	const a = istAngebot({ betreff: mail.subject, inhalt: (mail.uniqueBody && mail.uniqueBody.content) || (mail.body && mail.body.content) || '', anhaenge });
	if (!a.angebot) return nein('kein_angebot', { gruende: a.gruende });
	return { erfassen: true, grund: 'angebot', gruende: a.gruende };
}

/**
 * Hat der Kunde nach `seit` im Mailverlauf geantwortet? messages: Graph-Mails des Verlaufs (from, receivedDateTime, isDraft).
 * Jede eingegangene Mail, die nicht vom eigenen Postfach kommt, zählt als Antwort.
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

/** Datum für den Mailtext ("14.12.2026" bzw. "14 December 2026"). */
function datumText(iso, zone, sprache) {
	const d = new Date(iso);
	if (!Number.isFinite(d.getTime())) return '';
	if (sprache === 'en') return new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
	return new Intl.DateTimeFormat('de-DE', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

/**
 * Nachfass-Text (feste Vorlage, Sie/Du/Englisch), mit Signatur und KI-Hinweis über entwurf.zuHtml.
 * @returns {{ text: string, html: string }}
 */
function nachfassText({ config, name, gesendet_am, zone, referenz, nr, entwurf }) {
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
	const txt = t.join('\n');
	return { text: txt, html: entwurf.zuHtml(txt, config, referenz) };
}

function esc(s) {
	return text(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Teams-Meldung zum angelegten Nachfass-Entwurf (Kanal "2 Rückfragen", Anlass angebot_nachfassen). */
function karteHtml({ vorgang, gesendet_am, zone, tage, nr, anzahl, entwurf_link, entwurf_ok }) {
	const v = vorgang || {};
	const wer = v.absender_name ? `${esc(v.absender_name)} &lt;${esc(v.absender_adresse)}&gt;` : esc(v.absender_adresse);
	const datum = datumText(gesendet_am, zone || 'Europe/Berlin', 'de');
	const teile = [
		'<b>Angebot unbeantwortet – Nachfassen</b>',
		'',
		`Vorgangsnummer: <b>${esc(v.vorgangs_id)}</b>`,
		`Kunde: ${wer}`,
		v.betreff ? `<b>Betreff: ${esc(v.betreff)}</b>` : null,
		`Angebot verschickt am ${esc(datum)} – seit ${Number(tage)} Werktag${Number(tage) === 1 ? '' : 'en'} keine Antwort.${Number(anzahl) > 1 ? ` (Nachfassen ${Number(nr)} von ${Number(anzahl)})` : ''}`,
		'',
		entwurf_ok
			? 'Ein Nachfass-Entwurf liegt in Outlook im Mailverlauf (Ordner „Entwürfe“). Bitte prüfen und selbst senden – ohne Senden geht nichts an den Kunden.'
			: '⚠️ Der Nachfass-Entwurf konnte nicht angelegt werden. Bitte selbst beim Kunden nachfragen.',
	];
	let html = teile.filter((x) => x !== null).join('<br>');
	if (entwurf_ok && /^https:\/\//.test(text(entwurf_link))) html += `<br><br><a href="${esc(entwurf_link)}">Entwurf in Outlook öffnen</a>`;
	return html;
}

/** Zeile für epa_angebote beim Erfassen. */
function neueZeile({ kunde_id, vorgang, mail, angebote, cfg, fristen, angebot_id }) {
	const gesendet = new Date(mail.sentDateTime || mail.receivedDateTime || Date.now()).toISOString();
	return {
		angebot_id,
		kunde_id,
		vorgangs_id: vorgang.vorgangs_id,
		conversation_id: mail.conversationId,
		angebot_message_id: mail.internetMessageId || '',
		gesendet_am: gesendet,
		faellig_am: faelligAm(gesendet, angebote.tage, cfg, fristen),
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
function entscheiden({ zeile, angebote, vorgang, jetzt, im_dienst, beantwortet }) {
	if (!zeile || zeile.status !== STATUS.OFFEN) return { weg: 'beenden', grund: 'nicht_offen' };
	if (!angebote) return { weg: 'beenden', grund: 'aus' };
	if (!vorgang) return { weg: 'beenden', grund: 'kein_vorgang' };
	if (beantwortet) return { weg: 'beantwortet', grund: 'antwort' };
	if (new Date(zeile.faellig_am).getTime() > new Date(jetzt).getTime()) return { weg: 'warten', grund: 'nicht_faellig' };
	if (!im_dienst) return { weg: 'warten', grund: 'ausser_geschaeftszeit' };
	return { weg: 'nachfassen', grund: 'faellig' };
}

/** Änderung an der Zeile nach dem Nachfassen. Weitere Runde nur, solange anzahl nicht erreicht ist. */
function nachNachfassen({ zeile, angebote, cfg, fristen, jetzt, entwurf_id, aufbewahrung_tage }) {
	const nr = Number(zeile.nachfass_nr || 0) + 1;
	const weiter = nr < angebote.anzahl;
	const z = { nachfass_nr: nr, entwurf_id: entwurf_id || '', status: weiter ? STATUS.OFFEN : STATUS.NACHGEFASST };
	if (weiter) z.faellig_am = faelligAm(jetzt, angebote.tage, cfg, fristen);
	else Object.assign(z, abschluss(jetzt, aufbewahrung_tage));
	return z;
}

/** Abschlussfelder: erledigt_am und loeschen_ab (nach der Aufbewahrungsfrist des Kunden, sonst 30 Tage). */
function abschluss(jetzt, aufbewahrung_tage) {
	const tage = Number.isFinite(Number(aufbewahrung_tage)) && Number(aufbewahrung_tage) > 0 ? Number(aufbewahrung_tage) : 30;
	const j = new Date(jetzt);
	return { erledigt_am: j.toISOString(), loeschen_ab: new Date(j.getTime() + tage * 86400000).toISOString() };
}

module.exports = { STATUS, istAngebot, istAgentenMail, faelligAm, erfassungPruefen, antwortErhalten, datumText, nachfassText, karteHtml, neueZeile, entscheiden, nachNachfassen, abschluss };
