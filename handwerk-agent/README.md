# Handwerk-Agent

Anfragen & Angebote für Handwerk und Bau (SHK, Elektro, Dachdecker, Metallbau, Fensterbau, Trockenbau).
Config-driven, je Kunde eine eigene n8n-Kopie. Aufbau: siehe [ARCHITEKTUR.md](ARCHITEKTUR.md).

## Stufe 2 (dieser Stand: Stufe 1 + Outlook-Labels)

- **Anfragen:** Posteingang alle 10 Minuten → KI (OpenAI, ohne Tools) liest die Angaben aus →
  Rückfrage-Entwurf (Pflichtangabe fehlt, höchstens 3 Fragen aus dem Sheet) oder Antwort-Entwurf in Outlook.
  Gehört die Arbeit eindeutig zu einem anderen Gewerk: kein Entwurf, Labels „Fremdes Gewerk“ + „Bitte prüfen“ (Ausnahmen als „Hinweis“ ins Sheet).
  Antwortet der Kunde auf die Rückfrage, wird neu ausgewertet.
- **Angebote:** Gesendete Elemente → Angebot erkannt (Wörter aus „Angebot erkennen“) → gemerkt mit Frist
  (Werktage inkl. Feiertage/Bundesland oder Kalendertage, früher bei „gültig bis“).
- **Nachfassen:** stündlich 6–19 Uhr → alle offenen Angebote auf eine Kundenantwort prüfen (auch vor der Frist: dann sofort „beantwortet“ + Bestätigungs-Entwurf auf die Kundenantwort, kein Nachfassen). Erst nach der Frist ohne Antwort: Nachfass-Entwurf mit Nachfass-Satz aus dem Sheet.
- **Fehler:** gemeinsamer Fehler-Workflow → Telegram, erste Zeile Firmenname.
- **Outlook-Labels** (Kategorien), höchstens 2 je Mail (Status + ggf. „Dringend“), eigene Labels des Betriebs bleiben:
  Anfragen: Anfrage – Rückfrage · Anfrage – vollständig · Fremdes Gewerk · Dringend · Bitte prüfen (KI unsicher).
  Angebote: Angebot – offen · Angebot – beantwortet (auch auf der Kundenantwort) · Angebot – nachgefasst · Angebot – unzustellbar.
  Namen im Sheet änderbar (Felder „Label …“, leer = Vorgabe); fehlende Labels legt der Agent stündlich im Postfach an.
- Es wird **nie** gesendet, nur Entwürfe. Teams kommt in der nächsten Stufe.

## Inhalt

| Pfad | Zweck |
|---|---|
| `src/config.js` | Google Sheet lesen und prüfen (Blätter Regeln und Kunden, alles untereinander) |
| `src/agent.js` | Kunde laden, Zeitfenster, Mails einordnen, KI-Auftrag/-Ergebnis, Entwurf |
| `src/angebote.js`, `src/ipsVerlauf.js` | Antwort-Erkennung, Nachfass-Text |
| `src/ipsAngebot.js`, `src/fristen.js`, `src/entwurf.js` | Werktage, Feiertage, „gültig bis“, Textbausteine |
| `src/alarm.js` | Telegram-Meldung des Fehler-Workflows |
| `src/vorlage.js` | Startinhalt für das Sheet (Regeln je Gewerk, Kunden-Abschnitt) |
| `workflows-src/` | Workflow-Quellen (Vorlage, Fehleralarm) |
| `workflows/` | gebaute JSONs (`npm run build`), Module sind in die Code-Nodes eingebettet |

## Befehle

```
npm install
npm run check   # bauen + prüfen + Tests (10.540 Unit Tests)
```

Die gebauten Workflows enthalten nur Platzhalter (`<kunde-id>`, `<sheet-id>`, `<chat-id>`) und keine Zugänge;
die werden beim Einspielen in n8n gesetzt.

## Wichtig beim Einrichten

- **Der Fehleralarm muss veröffentlicht (aktiv) sein.** n8n startet einen Fehler-Workflow nur in seiner
  veröffentlichten Version; ohne Veröffentlichung kommt kein Telegram-Alarm (live geprüft).
- Neuer Kunde: Abschnitt `# Kunde: <kunde-id>` im Blatt „Kunden“ anlegen (Gewerk eintragen), Vorlage
  duplizieren, als „Handwerk-Agent – <kunde-id>“ benennen, im Node „Einstellungen“ die `kunde_id` setzen,
  veröffentlichen. Die Regeln kommen über das Gewerk aus dem Blatt „Regeln“.
