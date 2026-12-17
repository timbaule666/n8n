#!/usr/bin/env node
'use strict';
// Strukturprüfung der erzeugten Workflows (ohne n8n-Instanz).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT, VERSIONEN } = require('./lib/n8n');

const SECRET_MUSTER = [
	[/sk-(proj-)?[A-Za-z0-9_-]{20,}/, 'OpenAI-Schlüssel'],
	[/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\./, 'JWT/Access-Token'],
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'privater Schlüssel'],
	[/\b(client_secret|password|passwort|api_key|apikey)"\s*:\s*"(?!<)[^"=][^"]{5,}"/i, 'Passwort/Secret-Feld'],
	[/https?:\/\/[^\s"'/]*:[^\s"'@/]+@/, 'Zugangsdaten in URL'],
	[/\d{9,}:[A-Za-z0-9_-]{30,}/, 'Telegram-Bot-Token'],
];

/** Alle $('Node')-Verweise in Code und Ausdrücken. */
function verweise(n) {
	const t = JSON.stringify(n.parameters);
	return [...t.matchAll(/\$\(\\?'([^'\\]+)\\?'\)/g)].map((m) => m[1]);
}

function pruefeWorkflow(json) {
	const fehler = [];
	const namen = new Set();
	for (const n of json.nodes) {
		if (namen.has(n.name)) fehler.push(`Node-Name doppelt: ${n.name}`);
		namen.add(n.name);
	}
	for (const n of json.nodes) {
		if (VERSIONEN[n.type] !== n.typeVersion) fehler.push(`${n.name}: Version ${n.typeVersion} für ${n.type} nicht geprüft`);
		if (/^(Code|If|Switch|HTTP Request)\d*$/.test(n.name)) fehler.push(`${n.name}: Node-Name nicht sprechend`);
		if (n.credentials) fehler.push(`${n.name}: enthält Credentials (werden beim Einspielen zugewiesen)`);
		for (const v of verweise(n)) if (!namen.has(v)) fehler.push(`${n.name}: verweist auf unbekannten Node "${v}"`);
		if (n.type === 'n8n-nodes-base.code') {
			try {
				new vm.Script(`(async function () {\n${n.parameters.jsCode}\n})`, { filename: n.name });
			} catch (e) {
				fehler.push(`${n.name}: Syntaxfehler im Code: ${e.message}`);
			}
		}
		if (n.type === 'n8n-nodes-base.dataTable') {
			const t = n.parameters.dataTableId;
			if (!t || t.mode !== 'name' || !/^hb_[a-z_]+$/.test(t.value)) fehler.push(`${n.name}: Data Table muss per Name (hb_…) referenziert sein`);
			if (['update', 'upsert', 'deleteRows'].includes(n.parameters.operation) && !(n.parameters.filters && n.parameters.filters.conditions.length)) fehler.push(`${n.name}: ${n.parameters.operation} ohne Bedingung`);
			if (n.parameters.operation === 'deleteRows' && n.parameters.matchType !== 'allConditions') fehler.push(`${n.name}: Löschen nur mit "alle Bedingungen"`);
			if (n.parameters.operation !== 'insert' && !n.parameters.filters.conditions.some((c) => c.keyName === 'kunde_id' || c.keyName === 'id')) fehler.push(`${n.name}: ohne Bedingung auf kunde_id`);
		}
		if (n.type === 'n8n-nodes-base.httpRequest') {
			const p = n.parameters;
			if (p.authentication !== 'predefinedCredentialType' || !p.nodeCredentialType) fehler.push(`${n.name}: HTTP-Aufruf ohne vordefiniertes Credential`);
			if (/[?&](api[_-]?key|token|access_token)=/i.test(String(p.url))) fehler.push(`${n.name}: Secret in der URL`);
			if (p.sendHeaders && ((p.headerParameters && p.headerParameters.parameters) || [{}]).some((h) => String(h.name || '').toLowerCase() !== 'prefer')) fehler.push(`${n.name}: eigene Header (Secrets nur über Credentials)`);
			// Diese Stufe: kein Senden, kein Teams, keine Kategorien.
			if (/\/(send|sendMail)\b/.test(String(p.url))) fehler.push(`${n.name}: sendet Mails (nur Entwürfe erlaubt)`);
			if (/\/teams\/|masterCategories|categories/.test(JSON.stringify(p))) fehler.push(`${n.name}: Teams/Outlook-Kategorien gehören in eine spätere Stufe`);
		}
		if (n.type === 'n8n-nodes-base.webhook') fehler.push(`${n.name}: öffentlicher Webhook nicht vorgesehen`);
	}
	for (const [von, c] of Object.entries(json.connections)) {
		if (!namen.has(von)) fehler.push(`Verbindung von unbekanntem Node ${von}`);
		for (const ausgang of c.main) for (const z of ausgang) if (!namen.has(z.node)) fehler.push(`Verbindung zu unbekanntem Node ${z.node}`);
	}
	const verbunden = new Set(Object.keys(json.connections));
	for (const c of Object.values(json.connections)) for (const a of c.main) for (const z of a) verbunden.add(z.node);
	for (const n of json.nodes) if (n.type !== 'n8n-nodes-base.stickyNote' && !verbunden.has(n.name)) fehler.push(`${n.name}: nicht verbunden`);
	if (!json.nodes.some((n) => n.type === 'n8n-nodes-base.stickyNote')) fehler.push('Sticky Note mit Zweck fehlt');
	const text = JSON.stringify(json);
	for (const [re, was] of SECRET_MUSTER) if (re.test(text)) fehler.push(`möglicher Klartext-Secret (${was})`);
	if (json.settings.callerPolicy !== 'workflowsFromSameOwner') fehler.push('settings.callerPolicy muss workflowsFromSameOwner sein');
	return fehler;
}

function pruefeAlle() {
	const dir = path.join(ROOT, 'workflows');
	return fs.readdirSync(dir).filter((d) => d.endsWith('.json')).map((d) => ({ datei: `workflows/${d}`, fehler: pruefeWorkflow(JSON.parse(fs.readFileSync(path.join(dir, d), 'utf8'))) }));
}

if (require.main === module) {
	let ok = true;
	for (const r of pruefeAlle()) {
		console.log(`${r.fehler.length ? 'FEHLER' : 'ok    '} ${r.datei}`);
		for (const f of r.fehler) console.log(`       - ${f}`);
		if (r.fehler.length) ok = false;
	}
	process.exit(ok ? 0 : 1);
}

module.exports = { pruefeWorkflow, pruefeAlle };
