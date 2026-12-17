'use strict';
// Handwerk-Agent: gemeinsamer Fehler-Workflow aller Kunden-Kopien.
// Baut die Telegram-Meldung, wenn ein Lauf einer Kopie abbricht. Telegram ist NUR für Workflow-Fehler.
// - Erste Zeile immer der Kunde (Firmenname aus dem Sheet), damit klar ist, von wem die Meldung kommt.
// - Danach Schritt (Node), Fehler, Zeit und Ausführung (ID + Link).
// - Gleiche Meldungen (gleiche Kopie, gleicher Fehler) werden 6 Stunden lang nicht wiederholt.
// - E-Mail-Adressen werden unkenntlich gemacht.
// Reine Funktionen; der Speicher (Workflow-Static-Data) wird übergeben.

const STUNDE = 3600000;
const MAX_TEXT = 3500;
const SPERRE_STD = 6;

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

/** Darf diese Meldung jetzt gesendet werden? Merkt sich gesendete Meldungen im Speicher (7 Tage). */
function entprellen(speicher, schluessel, jetzt, sperreStunden = SPERRE_STD) {
	const s = speicher || {};
	if (!s.hb_alarm || typeof s.hb_alarm !== 'object' || Array.isArray(s.hb_alarm)) s.hb_alarm = {};
	const b = s.hb_alarm;
	const j = new Date(jetzt).getTime();
	for (const [k, t] of Object.entries(b)) if (!Number.isFinite(t) || j - t > 7 * 24 * STUNDE) delete b[k];
	const zuletzt = b[schluessel];
	if (Number.isFinite(zuletzt) && j - zuletzt < sperreStunden * STUNDE) return false;
	b[schluessel] = j;
	return true;
}

/** Ausgabe des Error Triggers in feste Felder. */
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
		ausfuehrung: /^[A-Za-z0-9_-]{1,40}$/.test(text(ex.id)) ? text(ex.id) : '',
		url: /^https:\/\//.test(text(ex.url)) ? text(ex.url) : '',
	};
}

/**
 * Zu welchem Kunden gehört die abgebrochene Kopie? Zuerst über die Workflow-ID (falls im Sheet eingetragen),
 * sonst über den Namen der Kopie ("Handwerk-Agent – <kunde_id>"); längstes passendes Kürzel gewinnt.
 */
function kundeFinden(kunden, f) {
	const l = Array.isArray(kunden) ? kunden : [];
	const perId = f.workflow_id ? l.find((k) => k.workflow_id && k.workflow_id === f.workflow_id) : null;
	if (perId) return perId;
	const name = text(f.workflow_name).toLowerCase();
	const passend = l.filter((k) => k.kunde_id && new RegExp(`(^|[^a-z0-9_-])${k.kunde_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_-])`).test(name));
	return passend.sort((a, b) => b.kunde_id.length - a.kunde_id.length)[0] || null;
}

/**
 * Telegram-Meldung zum Fehler bauen (oder null, wenn sie entprellt wird).
 * @param p.kunden  config.laden(...).kunden oder [] (Sheet nicht lesbar)
 */
function meldung({ fehler, kunden, sheet_ok, chat_id, jetzt, speicher, zone }) {
	const f = fehlerLesen(fehler);
	const k = kundeFinden(kunden, f);
	if (!entprellen(speicher, `lauf|${f.workflow_id}|${f.node}|${f.meldung}`, jetzt)) return null;
	const firma = text(k && k.cfg && k.cfg.firmenname).replace(/\s+/g, ' ').trim().slice(0, 80) || f.workflow_name || 'Handwerk-Agent';
	const zeilen = [
		`🏢 ${firma}`,
		`⚠️ Handwerk-Agent${k ? ` (${k.kunde_id})` : ''}: Lauf mit Fehler abgebrochen`,
		!k ? `Workflow: ${f.workflow_name || f.workflow_id || 'unbekannt'}` : null,
		f.node ? `Schritt: ${f.node}` : null,
		`Fehler: ${f.meldung}`,
		`Zeit: ${zeitText(jetzt, zone)} Uhr`,
		f.ausfuehrung ? `Ausführung: ${f.ausfuehrung}` : null,
		f.url ? f.url : null,
		sheet_ok ? null : '(Config-Sheet war nicht lesbar – Kunde nur über den Workflow-Namen erkannt.)',
		'Gleiche Meldungen werden 6 Stunden lang nicht wiederholt.',
	];
	return { chat_id: text(chat_id), text: zeilen.filter((z) => z !== null && z !== '').join('\n').slice(0, MAX_TEXT) };
}

module.exports = { SPERRE_STD, maskieren, entprellen, fehlerLesen, kundeFinden, meldung };
