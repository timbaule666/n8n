'use strict';
// Handwerk-Agent, Startpunkt: plant je Anlass die Aufrufe der Kunden-Workflows und baut die Telegram-Meldungen.
// - Anlässe: takt (alle 10 Minuten: neue Mails), stuendlich (Nachfassen + Zustand), bericht (Montag 8 Uhr),
//   fehler (Error Trigger: ein Kunden-Workflow ist abgebrochen).
// - Telegram nur bei technischen Fehlern: Sheet nicht lesbar, Fehler im Sheet, Kunden-Workflow abgebrochen,
//   Postfach/Teams nicht erreichbar. Gleiche Meldungen werden entprellt. E-Mail-Adressen werden unkenntlich gemacht.
// - Für neue Mails merkt sich der Startpunkt je Kunde, bis wann geprüft wurde (seit).
// Reine Funktionen; der Speicher (Workflow-Static-Data) wird übergeben.

const STUNDE = 3600000;
const MINUTE = 60000;
const MAX_TEXT = 3500;
const SPERRE = Object.freeze({ fehler: 6, sheet: 6, config: 24, zustand: 24 });
const ERSTER_BLICK_MIN = 15; // erster Lauf eines Kunden: so weit zurück nach neuen Mails sehen
const MAX_RUECKBLICK_STD = 24; // nach längerer Pause höchstens so weit zurück
const UEBERLAPPUNG_MIN = 1;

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

function bereich(speicher, name) {
	const s = speicher || {};
	if (!s[name] || typeof s[name] !== 'object' || Array.isArray(s[name])) s[name] = {};
	return s[name];
}

/** Darf diese Meldung jetzt gesendet werden? Merkt sich gesendete Meldungen im Speicher. */
function entprellen(speicher, schluessel, jetzt, sperreStunden) {
	const b = bereich(speicher, 'hb_alarm');
	const j = new Date(jetzt).getTime();
	for (const [k, t] of Object.entries(b)) if (!Number.isFinite(t) || j - t > 7 * 24 * STUNDE) delete b[k];
	const zuletzt = b[schluessel];
	if (Number.isFinite(zuletzt) && j - zuletzt < sperreStunden * STUNDE) return false;
	b[schluessel] = j;
	return true;
}

function kopf(firmenname, kunde_id) {
	const n = text(firmenname).replace(/\s+/g, ' ').trim().slice(0, 80) || text(kunde_id).trim() || 'Handwerk-Agent';
	return [`🏢 ${n}`, `⚠️ Handwerk-Agent${kunde_id ? ` (${text(kunde_id)})` : ''}`];
}

function meldung(chat_id, zeilen) {
	return { chat_id: text(chat_id), text: zeilen.filter((z) => z !== null && z !== undefined && z !== '').join('\n').slice(0, MAX_TEXT) };
}

/** Welcher Anlass? lief = (Node-Name) => boolean */
function anlass(lief) {
	if (lief('Bei Fehler')) return 'fehler';
	if (lief('Wochenbericht')) return 'bericht';
	if (lief('Stündlich')) return 'stuendlich';
	return 'takt';
}

/** Ab wann nach neuen Mails sehen (je Kunde). */
function seitFuer(speicher, kunde_id, jetzt) {
	const j = new Date(jetzt).getTime();
	const t = bereich(speicher, 'hb_seit')[kunde_id];
	const fruehestens = j - MAX_RUECKBLICK_STD * STUNDE;
	if (!Number.isFinite(t)) return new Date(j - ERSTER_BLICK_MIN * MINUTE).toISOString();
	return new Date(Math.min(j, Math.max(t, fruehestens))).toISOString();
}

/**
 * Aufrufe und Meldungen für einen Anlass planen.
 * @param p.config   Ergebnis von hbConfig.laden (oder null, wenn das Sheet nicht lesbar war)
 * @param p.sheet_status HTTP-Status beim Lesen des Sheets
 * @param p.fehler   bei Anlass fehler: Ausgabe des Error Triggers
 * @returns {{ aufrufe: object[], meldungen: Array<{ chat_id, text }> }}
 */
function planen({ anlass: a, config, sheet_status, jetzt, speicher, betreiber_chat, zone, fehler }) {
	const aufrufe = [];
	const meldungen = [];
	const z = zone || 'Europe/Berlin';
	if (!config) {
		if (entprellen(speicher, `sheet|${sheet_status}`, jetzt, SPERRE.sheet)) {
			meldungen.push(meldung(betreiber_chat, [...kopf('Startpunkt', ''), `Config-Sheet nicht lesbar (HTTP ${Number(sheet_status) || 'keine Antwort'}). Es laufen keine Kunden.`, `Zeit: ${zeitText(jetzt, z)} Uhr`, 'Bitte Google-Sheets-Zugang und Freigabe prüfen.']));
		}
		return { aufrufe, meldungen };
	}
	if (a === 'fehler') {
		const f = fehlerLesen(fehler);
		const k = (config.kunden || []).find((x) => x.workflow_id && x.workflow_id === f.workflow_id) || null;
		// Gleicher Schlüssel wie aufrufFehler: bricht ein Kunden-Workflow ab, kommt die Meldung nur einmal (Error Trigger oder Aufruf).
		if (entprellen(speicher, `lauf|${f.workflow_id}|${f.meldung}`, jetzt, SPERRE.fehler)) {
			meldungen.push(meldung(k && k.cfg.telegram_chat_id ? k.cfg.telegram_chat_id : betreiber_chat, [
				...kopf(k ? k.cfg.firmenname : f.workflow_name, k ? k.kunde_id : ''),
				'Ein Lauf ist mit Fehler abgebrochen.',
				f.workflow_name && !k ? `Workflow: ${f.workflow_name}` : null,
				f.node ? `Schritt: ${f.node}` : null,
				`Fehler: ${f.meldung}`,
				`Zeit: ${zeitText(jetzt, z)} Uhr`,
				f.url ? `Ausführung: ${f.url}` : null,
				'Gleiche Meldungen werden 6 Stunden lang nicht wiederholt.',
			]));
		}
		return { aufrufe, meldungen };
	}
	if ((config.fehler || []).length) {
		const schluessel = `config|${config.fehler.join('|')}`;
		if (entprellen(speicher, schluessel, jetzt, SPERRE.config)) {
			meldungen.push(meldung(betreiber_chat, [...kopf('Startpunkt', ''), 'Fehler im Config-Sheet:', ...config.fehler.slice(0, 10).map((x) => `• ${maskieren(x, 200)}`), config.fehler.length > 10 ? `… und ${config.fehler.length - 10} weitere` : null, 'Fehlerhafte Zeilen werden ignoriert. Diese Meldung kommt höchstens einmal am Tag.']));
		}
	}
	for (const k of config.kunden || []) {
		if (k.fehler.length) {
			if (entprellen(speicher, `kunde|${k.kunde_id}|${k.fehler.join('|')}`, jetzt, SPERRE.config)) {
				const chat = /^-?\d{5,20}$/.test(text(k.cfg.telegram_chat_id)) ? k.cfg.telegram_chat_id : betreiber_chat;
				meldungen.push(meldung(chat, [...kopf(k.cfg.firmenname, k.kunde_id), 'Einstellungen im Sheet unvollständig – dieser Kunde läuft nicht:', ...k.fehler.slice(0, 10).map((x) => `• ${maskieren(x, 200)}`), 'Diese Meldung kommt höchstens einmal am Tag.']));
			}
			continue;
		}
		if (!k.aktiv) continue;
		const cfg_text = JSON.stringify({ ...k.cfg, regeln: k.regeln });
		const basis = { kunde_id: k.kunde_id, workflow_id: k.workflow_id, firmenname: k.cfg.firmenname, telegram_chat_id: k.cfg.telegram_chat_id, cfg_text, jetzt, seit: '' };
		if (a === 'takt') aufrufe.push({ ...basis, aktion: 'mails', seit: seitFuer(speicher, k.kunde_id, jetzt) });
		else if (a === 'stuendlich') aufrufe.push({ ...basis, aktion: 'nachfassen' }, { ...basis, aktion: 'zustand' });
		else if (a === 'bericht' && k.cfg.wochenbericht !== false) aufrufe.push({ ...basis, aktion: 'bericht' });
	}
	return { aufrufe, meldungen };
}

/** Error-Trigger-Ausgabe in feste Felder. */
function fehlerLesen(e) {
	const x = e || {};
	const ex = x.execution || {};
	const tr = x.trigger || {};
	const wf = x.workflow || {};
	const err = ex.error || tr.error || {};
	const node = (err.node && (err.node.name || err.node)) || ex.lastNodeExecuted || '';
	return {
		workflow_id: text(wf.id),
		workflow_name: maskieren(wf.name, 80),
		node: text(typeof node === 'string' ? node : '').slice(0, 80),
		meldung: maskieren(err.message || err.description || 'unbekannter Fehler'),
		url: /^https:\/\//.test(text(ex.url)) ? text(ex.url) : '',
	};
}

/**
 * Nach einem erfolgreichen Aufruf: seit fortschreiben (mails) bzw. Zustand auswerten.
 * @param ergebnis erstes Ausgabe-Item des Kunden-Workflows (oder {})
 * @returns {{ chat_id, text } | null}
 */
function nachAufruf({ aufruf, ergebnis, jetzt, speicher, zone }) {
	const a = aufruf || {};
	if (a.aktion === 'mails') {
		const start = new Date(a.jetzt).getTime();
		if (Number.isFinite(start)) bereich(speicher, 'hb_seit')[a.kunde_id] = start - UEBERLAPPUNG_MIN * MINUTE;
		return null;
	}
	if (a.aktion !== 'zustand') return null;
	const r = ergebnis || {};
	const probleme = [];
	const p = Number(r.postfach_status);
	if (p !== 200) probleme.push(p === 401 || p === 403 ? `Outlook-Postfach: Anmeldung abgelaufen oder keine Berechtigung (HTTP ${p}). Bitte das Outlook-Credential neu verbinden.` : `Outlook-Postfach nicht erreichbar (HTTP ${p || 'keine Antwort'}).`);
	const t = Number(r.teams_status);
	if (t !== 200) probleme.push(t === 401 || t === 403 ? `Teams-Kanal: Anmeldung abgelaufen oder keine Berechtigung (HTTP ${t}). Bitte das Teams-Credential neu verbinden.` : `Teams-Kanal nicht erreichbar (HTTP ${t || 'keine Antwort'}).`);
	const zustaende = bereich(speicher, 'hb_zustand');
	const vorher = text(zustaende[a.kunde_id]);
	const schluessel = probleme.join('|');
	const [z1, z2] = kopf(a.firmenname, a.kunde_id);
	if (!probleme.length) {
		delete zustaende[a.kunde_id];
		return vorher ? meldung(a.telegram_chat_id, [z1, z2.replace('⚠️', '✅'), 'Wieder in Ordnung: Postfach und Teams erreichbar.']) : null;
	}
	zustaende[a.kunde_id] = schluessel;
	if (!entprellen(speicher, `zustand|${a.kunde_id}|${schluessel}`, jetzt, vorher === schluessel ? SPERRE.zustand : 0)) return null;
	return meldung(a.telegram_chat_id, [z1, z2, ...probleme.map((x) => `• ${x}`), `Zeit: ${zeitText(jetzt, zone)} Uhr`, 'Solange das Problem besteht, kommt diese Meldung einmal am Tag.']);
}

/** Aufruf des Kunden-Workflows ist fehlgeschlagen (Fehlerausgang des Aufruf-Nodes). */
function aufrufFehler({ aufruf, fehler, jetzt, speicher, zone }) {
	const a = aufruf || {};
	const m = maskieren(fehler && (fehler.message || fehler.error || fehler.description) ? (fehler.message || fehler.error || fehler.description) : 'unbekannter Fehler');
	if (!entprellen(speicher, `lauf|${a.workflow_id}|${m}`, jetzt, SPERRE.fehler)) return null;
	return meldung(a.telegram_chat_id, [...kopf(a.firmenname, a.kunde_id), `Kunden-Workflow konnte nicht ausgeführt werden (${text(a.aktion)}).`, `Fehler: ${m}`, `Zeit: ${zeitText(jetzt, zone)} Uhr`, 'Gleiche Meldungen werden 6 Stunden lang nicht wiederholt.']);
}

module.exports = { SPERRE, maskieren, entprellen, anlass, seitFuer, planen, fehlerLesen, nachAufruf, aufrufFehler };
