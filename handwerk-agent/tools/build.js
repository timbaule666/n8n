#!/usr/bin/env node
'use strict';
// Erzeugt die Workflow-JSONs aus workflows-src/*.js (bettet die src/-Module in die Code-Nodes ein).
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./lib/n8n');

const DATEIEN = [
	['agent', 'Handwerk-Agent_Vorlage.json'],
	['fehleralarm', 'Handwerk-Agent_Fehleralarm.json'],
];

function bauen() {
	const ziel = path.join(ROOT, 'workflows');
	fs.mkdirSync(ziel, { recursive: true });
	return DATEIEN.map(([quelle, datei]) => {
		const json = require(path.join(ROOT, 'workflows-src', `${quelle}.js`))().json();
		fs.writeFileSync(path.join(ziel, datei), JSON.stringify(json, null, 2) + '\n');
		return { datei, name: json.name, nodes: json.nodes.length };
	});
}

if (require.main === module) {
	for (const r of bauen()) console.log(`workflows/${r.datei}`.padEnd(44), String(r.nodes).padStart(3), 'Nodes');
}

module.exports = { bauen, DATEIEN };
