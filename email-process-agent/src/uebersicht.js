'use strict';
// Übersichtsseite je Kunde (EPA-12) und tägliche Zusammenfassung in Teams (EPA-13).
// Zugang über einen geheimen Link: 32 Byte Zufall, gespeichert wird nur der SHA-256-Hash (Tabelle
// epa_uebersicht_zugaenge). Der Kunde ergibt sich allein aus dem Zugang, nie aus der Adresse. Jede tägliche
// Zusammenfassung bringt einen neuen Link mit; jeder Link läuft nach LINK_TAGE ab.

const LINK_TAGE = 30;
const PFAD = 'epa-uebersicht';
const TOKEN_MUSTER = /^[A-Za-z0-9_-]{43}$/;
const MAX_LISTE_TEAMS = 5;

// Reihenfolge = Reihenfolge auf der Seite. Abgeschlossen und Ignoriert werden nicht gezeigt.
const GRUPPEN = Object.freeze([
	{ key: 'klaerung', titel: 'Klärung nötig', status: ['Eskaliert / Manuell', 'Zuordnung unklar', 'Klassifizierung unklar'], text: 'Hier muss ein Mitarbeiter entscheiden oder den Kunden anrufen.' },
	{ key: 'freigabe', titel: 'Wartet auf Freigabe', status: ['Freigabe ausstehend'], text: 'Eine Rückfrage oder Erinnerung liegt als Entwurf bereit und wartet auf den Klick eines Freigebers.' },
	{ key: 'bereit', titel: 'Bereit zur Bearbeitung', status: ['Bereit zur Bearbeitung'], text: 'Alle Pflichtangaben sind da.' },
	{ key: 'kunde', titel: 'Wartet auf Kunde', status: ['Warten auf Kunde'], text: 'Die Rückfrage ist gesendet, die Antwort des Kunden steht aus.' },
	{ key: 'system', titel: 'Wird gerade verarbeitet', status: ['Neu', 'In Prüfung', 'Lücken erkannt'], text: 'Der Agent ist gerade dabei.' },
]);

function tokenErzeugen(c) {
	const token = c.randomBytes(32).toString('base64url');
	return { token, hash: tokenHash(c, token) };
}

function tokenHash(c, token) {
	return c.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function istGueltigesToken(t) {
	return typeof t === 'string' && TOKEN_MUSTER.test(t);
}

function link(basis, token) {
	return `${String(basis).replace(/\/+$/, '')}/webhook/${PFAD}?k=${encodeURIComponent(token)}`;
}

/** Neue Zeile für epa_uebersicht_zugaenge. */
function zugangZeile({ kunde_id, hash, jetzt, tage = LINK_TAGE }) {
	const t = new Date(jetzt).getTime();
	return { kunde_id, schluessel_hash: hash, erstellt_am: new Date(t).toISOString(), ablauf: new Date(t + tage * 86400000).toISOString(), gesperrt_am: null };
}

// Zugänge zum Betreiber-Dashboard (EPA-14) liegen in derselben Tabelle mit dieser Kennung statt einer kunde_id.
const BETREIBER = '__betreiber__';

/**
 * betreiber: true = nur Betreiber-Zugänge gelten (EPA-14), sonst nur Kunden-Zugänge (EPA-12).
 * @returns {{ ok: true, kunde_id } | { ok: false, status, titel, text }}
 */
function zugangPruefen({ zugang, jetzt, betreiber = false }) {
	const nein = (status, titel, text) => ({ ok: false, status, titel, text });
	const passt = zugang && zugang.id !== undefined && zugang.kunde_id && (zugang.kunde_id === BETREIBER) === betreiber;
	if (!passt) return nein(404, 'Link ungültig', 'Dieser Link ist ungültig. Den aktuellen Link finden Sie in der täglichen Zusammenfassung in Teams.');
	if (zugang.gesperrt_am) return nein(403, 'Link gesperrt', 'Dieser Link wurde gesperrt. Den aktuellen Link finden Sie in der täglichen Zusammenfassung in Teams.');
	if (!(new Date(zugang.ablauf).getTime() > new Date(jetzt).getTime())) return nein(410, 'Link abgelaufen', 'Dieser Link ist abgelaufen. Den aktuellen Link finden Sie in der täglichen Zusammenfassung in Teams.');
	return { ok: true, kunde_id: zugang.kunde_id };
}

function json(wert, standard) {
	if (wert === null || wert === undefined || wert === '') return standard;
	if (typeof wert === 'object') return wert;
	try { return JSON.parse(wert); } catch (e) { return standard; }
}

function ms(t) {
	const x = new Date(t || NaN).getTime();
	return Number.isFinite(x) ? x : NaN;
}

/**
 * Ordnet die Vorgänge eines Kunden den Gruppen zu. Nur Zeilen dieses Kunden (zweite Sicherung neben dem Filter
 * beim Lesen). Älteste zuerst: Was am längsten liegt, steht oben.
 * @param {object} p
 * @param {object[]} p.vorgaenge Zeilen aus epa_vorgaenge
 * @param {object[]} p.freigaben offene Freigaben (status offen) dieses Kunden
 * @param {object[]} p.felder Zeilen aus epa_config_pflichtfelder (für Anzeigenamen)
 */
function gruppieren({ kunde_id, vorgaenge, freigaben, felder, jetzt }) {
	const name = {};
	for (const f of felder || []) if (f && f.feldname) name[f.feldname] = f.anzeigename || f.feldname;
	const anzeige = (feld) => name[feld] || String(feld).replace(/_/g, ' ');
	const offen = {};
	for (const f of freigaben || []) if (f && f.status === 'offen' && f.kunde_id === kunde_id) offen[f.freigabe_id] = f;
	const t = ms(jetzt);
	const gruppen = GRUPPEN.map((g) => ({ key: g.key, titel: g.titel, text: g.text, eintraege: [] }));
	const index = {};
	GRUPPEN.forEach((g, i) => g.status.forEach((s) => { index[s] = i; }));
	for (const v of vorgaenge || []) {
		if (!v || v.kunde_id !== kunde_id || !(v.status in index)) continue;
		const daten = json(v.extrahierte_daten, {});
		const fehlend = json(v.fehlende_felder, []);
		const seit = ms(v.updatedAt || v.createdAt);
		const fg = v.freigabe_id_aktuell ? offen[v.freigabe_id_aktuell] : null;
		gruppen[index[v.status]].eintraege.push({
			vorgangs_id: v.vorgangs_id,
			status: v.status,
			betreff: v.betreff || '',
			absender: v.absender_name ? `${v.absender_name} (${v.absender_adresse || ''})` : (v.absender_adresse || ''),
			seit: Number.isFinite(seit) ? new Date(seit).toISOString() : null,
			tage: Number.isFinite(seit) && Number.isFinite(t) ? Math.max(0, Math.floor((t - seit) / 86400000)) : null,
			eingang: v.erste_mail_am || null,
			frist: v.status === 'Warten auf Kunde' ? (v.antwort_frist || null) : null,
			erinnerungen: Number(v.erinnerungen_gesendet || 0),
			freigabe_bis: fg ? fg.ablauf : null,
			fehlend: (Array.isArray(fehlend) ? fehlend : []).filter((f) => f && f.feldname).map((f) => f.anzeigename || anzeige(f.feldname)),
			angaben: Object.entries(daten && typeof daten === 'object' ? daten : {})
				.map(([k, w]) => [anzeige(k), w && typeof w === 'object' ? w.wert : w])
				.filter(([, w]) => w !== null && w !== undefined && String(w).trim() !== ''),
			hinweis: v.spoofing_hinweis ? 'Absender möglicherweise gefälscht – bitte prüfen' : (json(v.konflikte, []).length ? 'Widersprüchliche Angaben – bitte prüfen' : ''),
			mail_link: /^https:\/\//.test(String(v.erste_mail_link || '')) ? v.erste_mail_link : null,
		});
	}
	for (const g of gruppen) g.eintraege.sort((a, b) => (ms(a.seit) || 0) - (ms(b.seit) || 0));
	return gruppen;
}

function zaehlen(gruppen) {
	const r = {};
	for (const g of gruppen || []) r[g.key] = g.eintraege.length;
	return r;
}

// ---------------------------------------------------------------- HTML

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function zeit(iso, zone, nurDatum) {
	if (!iso || !Number.isFinite(ms(iso))) return '';
	const o = nurDatum ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' };
	try { return new Date(iso).toLocaleString('de-DE', { ...o, timeZone: zone || 'Europe/Berlin' }); } catch (e) { return new Date(iso).toISOString(); }
}

const STIL = `:root{--bg:#f4f5f7;--karte:#fff;--text:#1d2433;--leise:#5b6475;--linie:#e3e6eb;--rot:#a3222b;--gelb:#9a6700;--gruen:#1f6f43;--blau:#1f5fa8;--grau:#5b6475}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--karte:#1d2128;--text:#e6e8ec;--leise:#9aa3b2;--linie:#2c313a;--rot:#e5737b;--gelb:#e0b44c;--gruen:#5cc28c;--blau:#7aaef0;--grau:#9aa3b2}}
body{font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;margin:0;background:var(--bg);color:var(--text)}
main{max-width:980px;margin:0 auto;padding:16px}h1{font-size:1.4rem;margin:8px 0 4px}h2{font-size:1.1rem;margin:0}
.leise{color:var(--leise);font-size:.9rem}.zahlen{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.zahl{background:var(--karte);border-radius:8px;padding:10px 14px;border-left:4px solid var(--g);min-width:120px;text-decoration:none;color:inherit}
.zahl b{display:block;font-size:1.5rem}section{margin:20px 0}.kopf{border-left:4px solid var(--g);padding-left:10px;margin-bottom:8px}
details{background:var(--karte);border-radius:8px;margin:6px 0;box-shadow:0 1px 2px rgba(0,0,0,.06)}
summary{cursor:pointer;padding:10px 12px;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
summary b{overflow-wrap:anywhere}.inhalt{padding:0 12px 12px}dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:8px 0}
dt{color:var(--leise)}dd{margin:0;overflow-wrap:anywhere}.warn{color:var(--rot)}a{color:var(--blau)}.leer{color:var(--leise);font-style:italic}
.klaerung{--g:var(--rot)}.freigabe{--g:var(--gelb)}.bereit{--g:var(--gruen)}.kunde{--g:var(--blau)}.system{--g:var(--grau)}`;

function eintragHtml(e, zone) {
	const zeilen = [
		['Status', e.status],
		['Von', e.absender],
		['Eingang', zeit(e.eingang, zone)],
		e.frist ? ['Antwortfrist', zeit(e.frist, zone)] : null,
		e.frist || e.erinnerungen ? ['Erinnerungen', String(e.erinnerungen)] : null,
		e.freigabe_bis ? ['Freigabe-Link gültig bis', zeit(e.freigabe_bis, zone)] : null,
		e.fehlend.length ? ['Fehlt noch', e.fehlend.join(', ')] : null,
	].filter(Boolean);
	const angaben = e.angaben.length ? `<p class="leise">Erkannte Angaben</p><dl>${e.angaben.map(([k, w]) => `<dt>${esc(k)}</dt><dd>${esc(w)}</dd>`).join('')}</dl>` : '';
	const seit = e.tage === null ? '' : e.tage === 0 ? 'seit heute' : e.tage === 1 ? 'seit 1 Tag' : `seit ${e.tage} Tagen`;
	return `<details><summary><b>${esc(e.betreff || '(ohne Betreff)')}</b><span class="leise">${esc(e.vorgangs_id)} · ${esc(seit)}</span>${e.hinweis ? `<span class="warn">${esc(e.hinweis)}</span>` : ''}</summary>
<div class="inhalt"><dl>${zeilen.map(([k, w]) => `<dt>${esc(k)}</dt><dd>${esc(w)}</dd>`).join('')}</dl>${angaben}${e.mail_link ? `<a href="${esc(e.mail_link)}" rel="noopener noreferrer">Originalmail in Outlook öffnen</a>` : ''}</div></details>`;
}

/** Ganze Seite. kunde: { kunde_id, postfach }; ablauf: Ablauf dieses Links. */
function seite({ kunde, gruppen, jetzt, zone, ablauf }) {
	const z = zaehlen(gruppen);
	const kacheln = gruppen.map((g) => `<a class="zahl ${g.key}" href="#${g.key}"><b>${z[g.key]}</b>${esc(g.titel)}</a>`).join('');
	const teile = gruppen.map((g) => `<section id="${g.key}" class="${g.key}"><div class="kopf"><h2>${esc(g.titel)} (${g.eintraege.length})</h2><span class="leise">${esc(g.text)}</span></div>
${g.eintraege.length ? g.eintraege.map((e) => eintragHtml(e, zone)).join('') : '<p class="leer">Keine Vorgänge.</p>'}</section>`).join('');
	return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Vorgänge</title><style>${STIL}</style></head><body><main>
<h1>Offene Vorgänge</h1><p class="leise">Postfach ${esc(kunde.postfach || kunde.kunde_id)} · Stand ${esc(zeit(jetzt, zone))} · Seite neu laden für den aktuellen Stand</p>
<div class="zahlen">${kacheln}</div>${teile}
<p class="leise">Dieser Link ist persönlich für Ihr Team und gültig bis ${esc(zeit(ablauf, zone, true))}. Bitte nicht weitergeben. Einen neuen Link bringt jede tägliche Zusammenfassung in Teams.</p>
</main></body></html>`;
}

function seiteMeldung(titel, text) {
	return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(titel)}</title><style>${STIL}</style></head><body><main><h1>${esc(titel)}</h1><p>${esc(text)}</p></main></body></html>`;
}

/** Tägliche Zusammenfassung für Teams (HTML wie die übrigen Meldungen). */
/**
 * Übersichtsseite (EPA-12) ein- oder ausgeschaltet. Aus: Die Tagesübersicht in Teams enthält keinen Link,
 * es werden keine Zugänge angelegt, EPA-12 ist in n8n nicht veröffentlicht (keine Ausführungen).
 */
const SEITE_AKTIV = false;

function zusammenfassung({ gruppen, link: url, ablauf, zone }) {
	const z = zaehlen(gruppen);
	const offen = (gruppen || []).reduce((n, g) => n + g.eintraege.length, 0);
	const zeilen = [`<b>📋 Tagesübersicht: ${offen === 0 ? 'keine offenen Vorgänge' : offen === 1 ? '1 offener Vorgang' : `${offen} offene Vorgänge`}</b>`];
	for (const g of gruppen || []) {
		if (!z[g.key] && g.key !== 'klaerung') continue;
		zeilen.push(`${esc(g.titel)}: <b>${z[g.key]}</b>`);
	}
	for (const key of ['klaerung', 'freigabe']) {
		const g = (gruppen || []).find((x) => x.key === key);
		if (!g || !g.eintraege.length) continue;
		zeilen.push('', `<b>${esc(g.titel)}</b> (älteste zuerst):`);
		for (const e of g.eintraege.slice(0, MAX_LISTE_TEAMS)) {
			const seit = e.tage === null ? '' : e.tage === 0 ? ', seit heute' : e.tage === 1 ? ', seit 1 Tag' : `, seit ${e.tage} Tagen`;
			zeilen.push(`• ${esc(e.vorgangs_id)}: ${esc(e.betreff || '(ohne Betreff)')}${esc(seit)}`);
		}
		if (g.eintraege.length > MAX_LISTE_TEAMS) zeilen.push(`… und ${g.eintraege.length - MAX_LISTE_TEAMS} weitere`);
	}
	if (url) zeilen.push('', `<a href="${esc(url)}">Alle Vorgänge ansehen</a> (Link gültig bis ${esc(zeit(ablauf, zone, true))}, bitte nicht weitergeben)`);
	return zeilen.join('<br>');
}

// ---------------------------------------------------------------- Tagesbericht (EPA-13, Teams-Karte vor Feierabend)

/**
 * Zahlen für den Tagesbericht eines Kunden.
 * Eingegangen = Mails im Zeitraum laut epa_audit_log: neue Vorgänge (STATUS → "Neu"), Kundenantworten
 * (ZUORDNUNG) und aussortierte Mails (Abwesenheitsnotiz, Blockliste …; ohne eigene Mails und Duplikate).
 * Erledigt = Vorgänge, die im Zeitraum auf "Abgeschlossen" gesetzt wurden. Warten auf Antwort = aktueller Stand.
 * Vortag = vorheriger Geschäftstag [vortag_start, vortag_ende). Dauer = Ø Zeit vom Anlegen des Vorgangs bis
 * "Bereit zur Bearbeitung" für die Vorgänge, die heute vollständig wurden (Anlage muss im gelesenen Audit liegen).
 */
function tagesberichtZahlen({ kunde_id, audit, gruppen, tag_start, vortag_start, vortag_ende, neue_vorgaenge, vorgangsarten, aktive_typen }) {
	const eigene = (audit || []).filter((a) => a && a.kunde_id === kunde_id);
	const zeitraum = (von, bis) => eigene.filter((a) => ms(a.createdAt) >= ms(von) && (bis ? ms(a.createdAt) < ms(bis) : true));
	const zaehle = (rows) => {
		const neu = rows.filter((a) => a.typ === 'STATUS' && a.neu === 'Neu' && !a.alt).length;
		const antworten = rows.filter((a) => a.typ === 'ZUORDNUNG').length;
		const aussortiert = rows.filter((a) => a.typ === 'SYSTEM' && /^nicht verarbeitet: /.test(String(a.neu || '')) && a.neu !== 'nicht verarbeitet: eigene_mail').length;
		const erledigt = new Set(rows.filter((a) => a.typ === 'STATUS' && a.neu === 'Abgeschlossen').map((a) => a.vorgangs_id)).size;
		return { eingegangen: neu + antworten + aussortiert, neu, antworten, aussortiert, erledigt };
	};
	const heute = zeitraum(tag_start);
	const h = zaehle(heute);
	const vortag = vortag_start && vortag_ende ? { ...zaehle(zeitraum(vortag_start, vortag_ende)), start: vortag_start } : null;
	const angelegt = {};
	for (const a of eigene) if (a.typ === 'STATUS' && a.neu === 'Neu' && !a.alt && a.vorgangs_id && !(a.vorgangs_id in angelegt)) angelegt[a.vorgangs_id] = ms(a.createdAt);
	const bereit = {};
	for (const a of heute) if (a.typ === 'STATUS' && a.neu === 'Bereit zur Bearbeitung' && a.vorgangs_id && !(a.vorgangs_id in bereit)) bereit[a.vorgangs_id] = ms(a.createdAt);
	const dauern = Object.entries(bereit).filter(([v, t]) => Number.isFinite(angelegt[v]) && t >= angelegt[v]).map(([v, t]) => (t - angelegt[v]) / 60000);
	const z = zaehlen(gruppen);
	// Neue Vorgänge von heute nach Vorgangsart (Name aus der Config), in der Reihenfolge der Config.
	const namen = vorgangsarten || {};
	const typen = [...(aktive_typen || Object.keys(namen))];
	const zahl = {};
	let keine = 0;
	let unklar = 0;
	for (const v of neue_vorgaenge || []) {
		if (!v || v.kunde_id !== kunde_id || !(ms(v.createdAt) >= ms(tag_start))) continue;
		if (v.vorgangstyp) {
			zahl[v.vorgangstyp] = (zahl[v.vorgangstyp] || 0) + 1;
			if (!typen.includes(v.vorgangstyp)) typen.push(v.vorgangstyp);
		} else if (v.status === 'Ignoriert') keine++;
		else unklar++;
	}
	const arten = typen.map((t) => ({ name: (namen[t] && namen[t].name) || String(t).replace(/_/g, ' '), anzahl: zahl[t] || 0 }));
	if (keine) arten.push({ name: 'Keine Anfrage', anzahl: keine });
	if (unklar) arten.push({ name: 'Art noch unklar', anzahl: unklar });
	return {
		...h,
		arten,
		warten: z.kunde || 0,
		offen: { freigabe: z.freigabe || 0, bereit: z.bereit || 0, klaerung: z.klaerung || 0 },
		vortag,
		dauer: dauern.length ? { anzahl: dauern.length, minuten: Math.round(dauern.reduce((x, y) => x + y, 0) / dauern.length) } : null,
	};
}

/** "45 Min.", "2,5 Std.", "3,2 Tage" */
function dauerText(min) {
	if (min < 60) return `${Math.max(1, Math.round(min))} Min.`;
	if (min < 2880) return `${(Math.round(min / 6) / 10).toLocaleString('de-DE')} Std.`;
	return `${(Math.round(min / 144) / 10).toLocaleString('de-DE')} Tage`;
}

function vergleich(heute, vortag) {
	const d = heute - vortag;
	if (d > 0) return `▲ ${d} mehr als am Vortag`;
	if (d < 0) return `▼ ${-d} weniger als am Vortag`;
	return 'gleich viele wie am Vortag';
}

// Teams-Kanäle für die Knöpfe (Namen wie src/kanaele.js KANAELE; test/uebersicht.test.js prüft das).
const KNOPF_KANAELE = Object.freeze([
	{ art: 'rueckfragen', name: '2 Rückfragen', titel: 'Rückfragen freigeben' },
	{ art: 'anfragen', name: '1 Vollständige Anfragen', titel: 'Vollständige Anfragen' },
]);

/** Teams-Deeplink auf einen Kanal. */
function kanalLink(team_id, channel_id, name) {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(team_id || '')) || !/^19:[^\s/?#]+$/.test(String(channel_id || ''))) return null;
	return `https://teams.microsoft.com/l/channel/${encodeURIComponent(channel_id)}/${encodeURIComponent(name)}?groupId=${team_id}`;
}

const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

function datumLang(iso, zone) {
	try {
		const d = new Date(iso);
		const teile = Object.fromEntries(new Intl.DateTimeFormat('de-DE', { timeZone: zone || 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d).map((p) => [p.type, p.value]));
		return `${teile.weekday}, ${teile.day}. ${teile.month} ${teile.year}`;
	} catch (e) { return `${TAGE[new Date(iso).getUTCDay()]}, ${new Date(iso).toISOString().slice(0, 10)}`; }
}

function datumKurz(iso, zone) {
	try { return new Intl.DateTimeFormat('de-DE', { timeZone: zone || 'Europe/Berlin', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)); } catch (e) { return String(iso).slice(0, 10); }
}

function mehrzahl(n, eins, viele) {
	return `${n} ${n === 1 ? eins : viele}`;
}

// Die vier Kacheln in der Reihenfolge und Farbe der Outlook-Markierungen (Rot, Gelb, Grün, Blau).
const KACHELN = Object.freeze([
	{ key: 'freigabe', titel: 'Rückfrage freigeben', farbe: 'attention', text: 'Rot' },
	{ key: 'warten', titel: 'Warte auf Antwort', farbe: 'warning', text: 'Gelb' },
	{ key: 'bereit', titel: 'Angaben vollständig', farbe: 'good', text: 'Grün' },
	{ key: 'erledigt', titel: 'Erledigt', farbe: 'accent', text: 'Blau' },
]);

function kachelWerte(z) {
	return { freigabe: z.offen.freigabe, warten: z.warten, bereit: z.offen.bereit, erledigt: z.erledigt };
}

/** Adaptive Card 1.4 "Tagesbericht": eingegangene Emails, darunter vier Kacheln wie die Outlook-Markierungen. */
function tagesberichtKarte({ zahlen: z, jetzt, zone, link: url, teams }) {
	const tb = (text, extra) => ({ type: 'TextBlock', text, wrap: true, ...(extra || {}) });
	const w = kachelWerte(z);
	const arten = [
		...(z.arten && z.arten.length ? z.arten.map((a) => ({ title: a.name, value: String(a.anzahl) })) : [{ title: 'Neue Anfragen', value: String(z.neu) }]),
		{ title: 'Kundenantworten', value: String(z.antworten) },
		...(z.aussortiert ? [{ title: 'Aussortiert (z. B. Abwesenheitsnotiz)', value: String(z.aussortiert) }] : []),
	];
	const trend = z.vortag ? z.eingegangen - z.vortag.eingegangen : null;
	const body = [
		tb('Tagesbericht', { size: 'large', weight: 'bolder', spacing: 'None' }),
		tb(datumLang(jetzt, zone), { isSubtle: true, spacing: 'None' }),
		tb(`${z.eingegangen} ${z.eingegangen === 1 ? 'Email' : 'Emails'} heute eingegangen`, { size: 'medium', weight: 'bolder', spacing: 'Medium' }),
		...(trend === null ? [] : [tb(vergleich(z.eingegangen, z.vortag.eingegangen), { size: 'small', spacing: 'None', ...(trend > 0 ? { color: 'good' } : trend < 0 ? { color: 'attention' } : { isSubtle: true }) })]),
		{ type: 'FactSet', spacing: 'Small', facts: arten },
		{ type: 'ColumnSet', spacing: 'Medium', separator: true, columns: KACHELN.map((k) => ({
			type: 'Column', width: 'stretch', items: [
				tb(String(w[k.key]), { size: 'extraLarge', weight: 'bolder', color: k.farbe, horizontalAlignment: 'center', spacing: 'None' }),
				tb(k.titel, { size: 'small', isSubtle: true, horizontalAlignment: 'center', spacing: 'None' }),
			],
		})) },
	];
	const fuss = [];
	if (z.vortag) fuss.push(`Vortag (${datumKurz(z.vortag.start, zone)}): ${z.vortag.eingegangen} eingegangen · ${z.vortag.erledigt} erledigt`);
	if (z.dauer) fuss.push(`⏱ Ø ${dauerText(z.dauer.minuten)} vom Eingang bis Angaben vollständig (${mehrzahl(z.dauer.anzahl, 'Vorgang', 'Vorgänge')} heute)`);
	if (fuss.length) body.push({ type: 'Container', separator: true, spacing: 'Medium', items: fuss.map((t, i) => tb(t, { size: 'small', isSubtle: true, spacing: i ? 'Small' : 'None' })) });
	if (z.offen.klaerung) body.push(tb(`Außerdem ${z.offen.klaerung === 1 ? 'braucht 1 Vorgang' : `brauchen ${z.offen.klaerung} Vorgänge`} eine Entscheidung (Kanal „Bitte ansehen“).`, { size: 'small', isSubtle: true, spacing: 'Medium' }));
	const karte = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body };
	const actions = [];
	const k = (teams && teams.kanaele) || {};
	for (const kn of KNOPF_KANAELE) {
		const l = kanalLink(teams && teams.team_id, k[kn.art], kn.name);
		if (l) actions.push({ type: 'Action.OpenUrl', title: kn.titel, url: l });
	}
	if (url && /^https:\/\//.test(url)) actions.push({ type: 'Action.OpenUrl', title: 'Alle Vorgänge ansehen', url });
	if (actions.length) karte.actions = actions;
	return karte;
}

/** Teams-Meldung: Text (Rückfall, falls Teams die Karte ablehnt) plus Karte im Marker <!--EPA_KARTE:base64-->. */
function tagesbericht({ zahlen: z, jetzt, zone, link: url, teams }) {
	const karte = tagesberichtKarte({ zahlen: z, jetzt, zone, link: url, teams });
	const w = kachelWerte(z);
	const text = [
		`<b>📊 Tagesbericht ${esc(datumLang(jetzt, zone))}</b>`,
		`Emails heute eingegangen: <b>${z.eingegangen}</b>`,
		...KACHELN.map((k) => `${k.text} – ${esc(k.titel)}: <b>${w[k.key]}</b>`),
	].join('<br>');
	return `${text}<!--EPA_KARTE:${Buffer.from(JSON.stringify(karte), 'utf8').toString('base64')}-->`;
}

module.exports = {
	BETREIBER, LINK_TAGE, PFAD, GRUPPEN, SEITE_AKTIV, tokenErzeugen, tokenHash, istGueltigesToken, link, zugangZeile, zugangPruefen,
	gruppieren, zaehlen, esc, seite, seiteMeldung, zusammenfassung, tagesberichtZahlen, tagesberichtKarte, tagesbericht, kanalLink, KNOPF_KANAELE,
};
