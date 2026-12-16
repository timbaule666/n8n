'use strict';
// IPS Angebotsüberwachung: Telegram-Meldungen an den Betreiber, wenn der Workflow hängt.
// - Fehler im Ablauf (Error Trigger im selben Workflow)
// - Zustand beim stündlichen Lauf: Outlook-Postfach und Teams-Kanal erreichbar? Angebote, die seit über einem Tag
//   fällig sind, aber nicht bearbeitet wurden (Hänger)?
// Meldungen werden entprellt (gleiche Meldung höchstens einmal in der Sperrzeit), damit stündliche Läufe nicht
// stündlich melden. Keine personenbezogenen Daten: E-Mail-Adressen in Fehlertexten werden unkenntlich gemacht.

const STUNDE = 3600000;
const HAENGER_STUNDEN = 26; // nachts läuft der Zeitplan 11 Stunden nicht; 26 h sind sicher "hängt"
const FEHLER_SPERRE_STUNDEN = 6;
const ZUSTAND_SPERRE_STUNDEN = 24;
const MAX_TEXT = 3500; // Telegram erlaubt 4096 Zeichen

function text(s) {
	return String(s ?? '');
}

/** E-Mail-Adressen unkenntlich machen, Länge begrenzen. */
function maskieren(s, max = 300) {
	const t = text(s).replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g, '***@***').replace(/\s+/g, ' ').trim();
	return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function zeitText(iso, zone) {
	const d = new Date(iso);
	if (!Number.isFinite(d.getTime())) return '';
	return new Intl.DateTimeFormat('de-DE', { timeZone: zone || 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

/** Nimmt die Ausgabe des Error Triggers (Ausführungsfehler oder Auslöserfehler) und macht daraus feste Felder. */
function fehlerLesen(e) {
	const x = e || {};
	const ex = x.execution || {};
	const tr = x.trigger || {};
	const err = ex.error || tr.error || {};
	const node = (err.node && (err.node.name || err.node)) || ex.lastNodeExecuted || '';
	return {
		art: ex.id !== undefined ? 'ausfuehrung' : 'ausloeser',
		node: text(typeof node === 'string' ? node : ''),
		meldung: maskieren(err.message || err.description || 'unbekannter Fehler'),
		url: /^https:\/\//.test(text(ex.url)) ? text(ex.url) : '',
		execution_id: text(ex.id ?? ''),
	};
}

/** Darf diese Meldung jetzt gesendet werden? Merkt sich gesendete Meldungen im Speicher (Workflow-Static-Data). */
function entprellen(speicher, schluessel, jetzt, sperreStunden) {
	const s = speicher || {};
	if (!s.ips_alarm || typeof s.ips_alarm !== 'object') s.ips_alarm = {};
	const j = new Date(jetzt).getTime();
	// Alte Einträge aufräumen
	for (const [k, t] of Object.entries(s.ips_alarm)) if (!Number.isFinite(t) || j - t > 7 * 24 * STUNDE) delete s.ips_alarm[k];
	const zuletzt = s.ips_alarm[schluessel];
	if (Number.isFinite(zuletzt) && j - zuletzt < sperreStunden * STUNDE) return false;
	s.ips_alarm[schluessel] = j;
	return true;
}

/** Telegram-Text für einen Fehler im Ablauf (oder null, wenn entprellt). */
function fehlerMeldung({ kunde_id, fehler, jetzt, zone, speicher }) {
	const f = fehler || {};
	if (!entprellen(speicher, `fehler|${f.node}|${f.meldung}`, jetzt, FEHLER_SPERRE_STUNDEN)) return null;
	const zeilen = [
		`⚠️ IPS Angebotsüberwachung (${text(kunde_id) || '?'})`,
		f.art === 'ausloeser' ? 'Ein Auslöser ist fehlgeschlagen.' : 'Ein Lauf ist mit Fehler abgebrochen.',
		f.node ? `Schritt: ${f.node}` : null,
		`Fehler: ${f.meldung || 'unbekannt'}`,
		`Zeit: ${zeitText(jetzt, zone)} Uhr`,
		f.url ? `Ausführung: ${f.url}` : null,
		'Gleiche Meldungen werden 6 Stunden lang nicht wiederholt.',
	];
	return zeilen.filter((z) => z !== null).join('\n').slice(0, MAX_TEXT);
}

/**
 * Zustand beim stündlichen Lauf prüfen.
 * @param p.postfach_status HTTP-Status der Abfrage "Gesendete Elemente" (Outlook)
 * @param p.teams_status    HTTP-Status der Abfrage des Teams-Kanals
 * @param p.faellige        fällige, offene Angebote (Zeilen mit faellig_am)
 * @returns {{ probleme: string[], text: string|null }} text = zu sendende Meldung oder null
 */
function zustandPruefen({ kunde_id, postfach_status, teams_status, faellige, jetzt, zone, speicher }) {
	const s = speicher || {};
	const j = new Date(jetzt).getTime();
	const probleme = [];
	const p = Number(postfach_status);
	if (p !== 200) probleme.push(p === 401 || p === 403 ? `Outlook-Postfach: Anmeldung abgelaufen oder keine Berechtigung (HTTP ${p}). Bitte das Outlook-Credential neu verbinden.` : `Outlook-Postfach nicht erreichbar (HTTP ${Number.isFinite(p) && p ? p : 'keine Antwort'}).`);
	const t = Number(teams_status);
	if (t !== 200) probleme.push(t === 401 || t === 403 ? `Teams-Kanal: Anmeldung abgelaufen oder keine Berechtigung (HTTP ${t}). Bitte das Teams-Credential neu verbinden.` : `Teams-Kanal nicht erreichbar (HTTP ${Number.isFinite(t) && t ? t : 'keine Antwort'}).`);
	const haenger = (faellige || []).filter((z) => z && z.angebot_id && Number.isFinite(new Date(z.faellig_am).getTime()) && j - new Date(z.faellig_am).getTime() > HAENGER_STUNDEN * STUNDE);
	if (haenger.length) probleme.push(`${haenger.length} Angebot${haenger.length === 1 ? ' ist' : 'e sind'} seit über einem Tag fällig, aber nicht bearbeitet.`);
	const kopf = `IPS Angebotsüberwachung (${text(kunde_id) || '?'})`;
	const schluessel = probleme.join('|');
	const vorher = text(s.ips_zustand);
	if (!probleme.length) {
		s.ips_zustand = '';
		if (vorher) return { probleme, text: `✅ ${kopf}\nWieder in Ordnung: Postfach und Teams erreichbar, keine hängenden Angebote.` };
		return { probleme, text: null };
	}
	s.ips_zustand = schluessel;
	if (vorher === schluessel && !entprellen(s, `zustand|${schluessel}`, jetzt, ZUSTAND_SPERRE_STUNDEN)) return { probleme, text: null };
	if (vorher !== schluessel) entprellen(s, `zustand|${schluessel}`, jetzt, 0);
	const zeilen = [`⚠️ ${kopf}`, ...probleme.map((x) => `• ${x}`), `Zeit: ${zeitText(jetzt, zone)} Uhr`, 'Solange das Problem besteht, kommt diese Meldung einmal am Tag.'];
	return { probleme, text: zeilen.join('\n').slice(0, MAX_TEXT) };
}

module.exports = { HAENGER_STUNDEN, FEHLER_SPERRE_STUNDEN, ZUSTAND_SPERRE_STUNDEN, maskieren, fehlerLesen, entprellen, fehlerMeldung, zustandPruefen };
