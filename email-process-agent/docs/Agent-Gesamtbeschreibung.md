# Email Process Agent (EPA) – Gesamtbeschreibung

Stand: 01.12.2026 · Anbieter: Intelligent Process Solutions (IPS) · Entwicklungsstand: technisch pilotbereit, erster Pilotkunde in Vorbereitung

Dieses Dokument beschreibt den Agenten vollständig (Zweck, Ablauf, Technik, Sicherheit, Betrieb, Kundensteuerung, Stand, Grenzen) und den aktuellen Stand der Pakete und Preise. Preise sind **Vorschläge, noch nicht endgültig festgelegt** (siehe Abschnitt 12).

---

## 1. Kurzfassung

Der Email Process Agent liest das Anfragen-Postfach eines Unternehmens (Microsoft 365 / Outlook) mit und übernimmt die Routine rund um eingehende Kundenanfragen:

- erkennt, ob eine Mail zu einem der **4 Bereiche** gehört: **Angebotsanfrage, Bestellung, Terminanfrage, Reklamation**
- liest die nötigen Angaben aus Mailtext und PDF-Anhängen aus
- prüft, ob alle Pflichtangaben vollständig und plausibel sind
- meldet vollständige Vorgänge im Microsoft-Teams-Kanal des Kunden
- bereitet bei fehlenden Angaben eine **Rückfrage an den Kunden** vor, die **erst nach Freigabe durch einen Mitarbeiter** versendet wird
- ordnet Kundenantworten dem Vorgang zu, ergänzt Angaben, fasst nach, erinnert und eskaliert an einen Menschen

Grundsätze: **Keine Mail geht ohne menschliche Freigabe raus. Unklare Mails werden nie gelöscht. Die KI hat keine Werkzeuge und trifft keine Entscheidungen – alle Entscheidungen trifft fester Code.**

Zielgruppe: kleine und mittlere Betriebe mit vielen Anfragen per E-Mail (z. B. Transport/Logistik, Großhandel, Handwerk, Dienstleister) mit Microsoft 365.

---

## 2. Die 4 Bereiche

Nur Mails aus diesen Bereichen werden zu Vorgängen. Alle anderen Mails (Newsletter, Werbung, Abwesenheitsnotizen, sonstige Anliegen) bleiben unangetastet im Postfach und erscheinen nicht in Teams.

| Bereich | Typische Pflichtangaben (Beispiel Testkunde Transport, je Kunde einstellbar) | Besonderheiten |
|---|---|---|
| **Angebotsanfrage** | Abhol-PLZ/Ort, Liefer-PLZ/Ort, Abholdatum, Gewicht (Tonnen → kg), Packstücke, Ladungsart, Ansprechpartner, Telefon | PLZ/Ort-Abgleich, Widerspruch Mailtext/PDF wird erkannt |
| **Bestellung** | Ware/Leistung, Menge, Bestellnummer (optional), Liefertermin, Liefer-PLZ/Ort, Ansprechpartner, Telefon | Stornierungen werden nicht als Bestellung behandelt, sondern gemeldet |
| **Terminanfrage** | Anlass, Wunschtermin, Uhrzeit (optional), Ort (optional), Ansprechpartner, Telefon | Prüft den Outlook-Kalender des Postfachs (frei/belegt), schlägt freie Zeiten vor; eingetragen wird erst nach Klick eines Mitarbeiters |
| **Reklamation** | Problem/Grund, betroffene Ware und Menge, Lieferdatum (in der Vergangenheit, max. 1 Jahr), Lieferschein-/Bestellnummer (optional), Ansprechpartner, Telefon | Rückfragen versprechen nie Ersatz, Gutschrift oder Erstattung |

**Bereiche je Kunde ein-/ausschaltbar (Baukasten):** Je Kunde gibt es einen Ja/Nein-Schalter pro Bereich (nur der Betreiber IPS schaltet). Nur eingeschaltete Bereiche werden erkannt. Regeln nicht gebuchter Bereiche können vorbereitet werden; laufende Vorgänge eines abgeschalteten Bereichs laufen zu Ende. Ein Bereich lässt sich jederzeit dazubuchen.

**Ausnahmen, die ein Mensch ansehen soll** (Kanal „Bitte ansehen“): Stornierung, Inhalt nur im Anhang, KI unsicher bei der Einordnung, weiteres Anliegen in derselben Mail (Mischmail), Manipulationsverdacht, maximale Rückfrage-Runden erreicht, Kunde reagiert nicht, Rückfrage unzustellbar.

---

## 3. Ablauf einer Mail

1. **Eingang:** Neue Mail im überwachten Postfach. Abwesenheitsnotizen, Newsletter, Blocklist-Absender werden vorab aussortiert (nicht gelöscht).
2. **Erkennen (KI-Klassifizierung):** Welcher Bereich? Konfidenz, Sprache, Manipulationsverdacht, weitere Anliegen.
3. **Auslesen (KI-Extraktion):** Angaben aus Mailtext und PDF-Text in ein festes Format.
4. **Prüfen (Code):** Pflichtangaben vorhanden? Plausibel (PLZ ↔ Ort, Datum, Zahl, Telefon, erlaubte Werte)? Widersprüche Mail/PDF?
5. **Ergebnis:**
   - **Vollständig:** Status „Bereit zur Bearbeitung“, Karte im Teams-Kanal „1 Vollständige Anfragen“, Outlook-Markierung grün („AI Geprüft“). Auf der Karte ein Knopf **„✅ Erledigt – Karte entfernen“**: Mitarbeiter bestätigt mit Namen, Vorgang wird abgeschlossen, Karte verschwindet, Protokollkarte in „Logs“.
   - **Lücken:** Rückfrage-Entwurf wird im Outlook-Thread angelegt, Freigabe-Karte im Kanal „2 Rückfragen“, Outlook-Markierung rot.
6. **Freigabe:** Mitarbeiter öffnet den Link aus Teams, sieht Vorgang, erkannte Angaben, fehlende Punkte und Entwurf – **freigeben, bearbeiten oder ablehnen**. Oder er verschickt den Entwurf direkt aus Outlook (wird erkannt).
7. **Warten:** Karte wandert nach „3 Warten auf Kunde“ (mit Frist), Outlook-Markierung gelb.
8. **Kundenantwort:** wird dem Vorgang zugeordnet (Thread, Vorgangsnummer, Ähnlichkeit), neue Angaben werden übernommen – bekannte Angaben werden nie überschrieben, Widersprüche gemeldet. Dann erneute Prüfung: vollständig → „Bereit“, sonst nächste Rückfrage-Runde.
9. **Nachfassen (stündlich, nur in Geschäftszeiten):** Erinnerung an den Kunden (mit Freigabe), Erinnerung an Freigeber, Erneuerung abgelaufener Freigabe-Links, Eskalation (z. B. 72 h offene Freigabe, Kunde reagiert nicht, maximale Runden).

Rückfragen bestehen aus **festen Textbausteinen** je fehlender Angabe; die KI formuliert nur den Rahmen. Eine Sperrliste verhindert Zusagen (Preis, Termin, Ersatz, Gutschrift, Erstattung, Kulanz, Schadensersatz) auf Deutsch und Englisch. Sprache folgt der Kundenmail (Deutsch/Englisch, weitere möglich).

---

## 4. Microsoft Teams: 6 Kanäle je Kunde

| Kanal | Inhalt |
|---|---|
| 1 Vollständige Anfragen | vollständige Vorgänge, Kalenderergebnis bei Terminen, Knopf „Erledigt“ |
| 2 Rückfragen | offene Freigaben (Entwurf prüfen, freigeben, bearbeiten, ablehnen) |
| 3 Warten auf Kunde | verschickte Rückfragen mit Frist |
| 4 Bitte ansehen | Ausnahmen (siehe Abschnitt 2) |
| 5 Systemmeldungen | Technik/Betrieb, Regel-Abgleich, Tagesübersicht, Zustellfehler |
| 6 Logs | eine Abschlusskarte pro Vorgang |

Karten werden beim Statuswechsel aktualisiert bzw. verschoben, erledigte Karten verschwinden. Zusätzlich: **Tagesübersicht** in Teams und eine Übersichtsseite (geheimer Link).

---

## 5. Technik

- **Plattform:** n8n Cloud (Workflow-Automatisierung), Microsoft Graph (Outlook, Kalender, Teams), OpenAI (aktuell gpt-4o-mini; EU-Anbieter möglich), Google Sheets (Kunden-Regeln).
- **Config-gesteuert:** Ein gemeinsamer Workflow-Satz für alle Kunden. Pro Kunde: eine Config-Zeile, Pflichtfelder mit Textbausteinen (n8n Data Tables), eine Kopie des Postfach-Workflows mit dessen Microsoft-Zugang, ein Teams-Team mit 6 Kanälen, optional ein Regel-Sheet.
- **Rund 35 Workflows**, u. a.: Eingang verarbeiten, Rückfrage anfordern, Antwort verarbeiten, Nachfassen/Eskalation, Fehlerbehandlung, Watchdog, Freigabe-Endpunkt, Löschjob, Regeln aus Google Sheets, Zustelltest, Tagesübersicht, Kalender-Endpunkt, Erledigt-Endpunkt; dazu Sub-Workflows (Config laden, Status setzen, LLM aufrufen, Benachrichtigen, Audit …).
- **KI-Aufgaben (drei, versionierte Prompts):** Klassifizierung, Extraktion, Entwurf. Die KI bekommt Text und liefert festes JSON, das gegen ein Schema geprüft wird.
- **Statusmodell** mit nur erlaubten Übergängen (z. B. Neu → In Prüfung → Bereit zur Bearbeitung / Lücken erkannt → Freigabe ausstehend → Warten auf Kunde → … → Abgeschlossen).
- **Quellcode:** Git-Repository; Workflows werden aus Quelltext generiert, ca. 1.330 automatische Tests.

---

## 6. Sicherheit und Datenschutz

- **Mensch entscheidet:** Ohne Freigabe verlässt keine Mail das Haus. Freigabe-Links sind einmalig, zeitlich begrenzt, nur als Hash gespeichert.
- **KI ohne Werkzeuge:** Die KI kann nichts auslösen; Mailinhalte gelten als nicht vertrauenswürdig. Manipulationsversuche (versteckte Anweisungen) werden doppelt geprüft und gemeldet.
- **Nichts wird gelöscht:** Eingegangene Mails bleiben immer im Postfach.
- **Datensparsamkeit:** Keine personenbezogenen Daten in Protokollen. Vorgangsdaten werden nach der Aufbewahrungsfrist automatisch gelöscht (Löschjob nachts; Standard 30 Tage).
- **Transparenz:** KI-Hinweis unter jeder ausgehenden Mail (Wortlaut je Kunde).
- **Zugänge** nur als n8n-Credentials, nie in Dateien oder Sheets.
- **Offen vor Echtbetrieb:** AVV und Datenschutzunterlagen je Kunde. Gespeicherte n8n-Ausführungen enthalten in der Pilotphase Mailinhalte (Frist laut n8n-Tarif); Reduktion ist nach stabilen Pilotwochen geplant.

---

## 7. Überwachung und Fehlercodes

- **Fehlerbehandlung:** Jeder Fehler wird klassifiziert, protokolliert und per Alarm gemeldet (aktuell Telegram an den Betreiber, alternativ Teams).
- **Fehlercodes E-xxx** in jedem Alarm, mit Verzeichnis zum Nachschlagen:
  - E-1xx KI (z. B. E-101 OpenAI nicht erreichbar, E-103 Schlüssel/Guthaben)
  - E-2xx Postfach (z. B. E-201 Anmeldung abgelaufen, E-203 Senden fehlgeschlagen)
  - E-3xx Teams (z. B. E-301 Anmeldung abgelaufen, E-302 Karte nicht zugestellt)
  - E-4xx Daten/Config (z. B. E-401 Config ungültig, E-404 unzulässiger Statuswechsel)
  - E-5xx Betrieb/Watchdog (z. B. E-501 Stille, E-503 Vorgang hängt, E-504 Zeitplan aus)
  - E-999 unbekannt
- **Watchdog:** prüft regelmäßig Stille im Postfach, zu lange offene Freigaben, hängende Vorgänge, Zeitpläne, Fehler ohne Alarm und Verbindungen zu KI, Postfach und Teams.
- **Zustelltest:** prüft, ob Mails das Postfach verlassen und ankommen; unzustellbare Rückfragen werden nach erfolgreichem Test erneut zur Freigabe gestellt.

---

## 8. Steuerung durch den Kunden (Google Sheet)

Jeder Kunde kann ein eigenes Regel-Sheet bekommen. Der Agent läuft auch ohne Sheet; das Sheet ist die Oberfläche, über die der Kunde selbst ändert. Änderungen werden **täglich um 06:20 Uhr** geprüft und übernommen; bei Fehlern wird nichts übernommen und die bisherigen Regeln gelten weiter (Rückmeldung im Reiter „Status“ und in Teams).

- **Reiter „Einstellungen“:** Anrede, Sprache, Signatur, KI-Hinweis, Antwortfrist, Frist nur in Geschäftszeiten, maximale Rückfrage-Runden, Erinnerungen (Abstand, Anzahl), Arbeitstage, Geschäftszeiten, Bundesland für Feiertage, zusätzliche freie Tage, Absender immer prüfen/ignorieren, Erinnerung an Freigeber, Gültigkeit Freigabe-Link, Aufbewahrung, Ordner für aussortierte Mails, Outlook-Markierungen, Signatur/KI-Hinweis je Fremdsprache.
- **Reiter „Bereiche“:** je Bereich eine Kopfzeile mit gebucht Ja/Nein (nur Info) und darunter die Angaben mit **Pflicht ja/nein** und **Rückfrage-Text** (Deutsch und weitere Sprachen).
- **Nicht im Sheet (nur IPS):** Postfach, Freigeber, Teams, gebuchte Bereiche, KI-Einstellungen, technische Eigenschaften der Angaben, neue Angaben.

---

## 9. Einrichtung eines Kunden (Onboarding)

1. Workshop: gebuchte Bereiche, Pflichtangaben, Rückfrage-Texte, Freigeber, Fristen, Geschäftszeiten.
2. AVV/Datenschutz.
3. Microsoft 365: Dienstkonto/Shared Mailbox, Teams-Team.
4. Config anlegen (inkl. Bereichs-Schalter), Pflichtfelder übertragen, Postfach-Workflow kopieren und Zugang hinterlegen.
5. Teams-Kanäle automatisch anlegen, Config prüfen, Zustelltest.
6. Testmails je gebuchtem Bereich (zuerst Testpostfach).
7. Regel-Sheet anlegen und freigeben.
8. Scharf schalten, erste Tagesübersicht zeigen.
9. **14 Tage Testlauf.**

Für die Einrichtung gibt es ein internes Einrichtungs-Sheet mit allen Werten und einer Checkliste.

---

## 10. Stand der Erprobung

- **Live getestet** (echtes Microsoft 365, Teams, Freigaben): Freigeben/Bearbeiten/Ablehnen, Direktversand aus Outlook, Kundenantwort mit weiteren Runden, Freigabe-Erinnerung/-Erneuerung, 72-h-Eskalation, Kunden-Erinnerung und „keine Reaktion“, Mischmails, „nur 4 Bereiche“, Erledigt-Knopf, Tagesübersicht, Bereichs-Schalter, Regel-Sheet-Abgleich, Fehleralarm mit Fehlercode.
- **Härtetests:** u. a. 60 neue Mails im 30-Sekunden-Takt plus Antwortrunde: 66 von 75 Prüfpunkten erfüllt (88 %), keine Mail ohne Freigabe, 0 Fehlalarme.
- **Betrieb seit Mitte November stabil**; einzige Störung war ein Netzwerkausfall bei n8n Cloud selbst (korrekt protokolliert).
- **Noch nicht live getestet:** unzustellbare Rückfrage, maximale Rückfrage-Runden, Kalender nach den letzten Umbauten, Erledigt bei vollständiger Kundenantwort, Menge (30–50 Mails/Tag), Einrichtung eines zweiten Kunden.
- **Eigene Einschätzung:** Agent ca. 8/10, Pilotreife ca. 7–8/10.

---

## 11. Grenzen

- Nur Microsoft 365 (Outlook + Teams); Kalender nur der des Postfachs.
- Der Agent schreibt **keine Angebote** und nennt keine Preise oder verbindlichen Termine – er sorgt dafür, dass Anfragen vollständig beim Team ankommen.
- Mischmails werden einem Bereich zugeordnet; weitere Anliegen erscheinen als Hinweis/Meldung.
- KI-Qualität hängt vom Modell ab (aktuell gpt-4o-mini); im Zweifel fragt der Code nach oder meldet, statt zu raten.
- Fällt n8n Cloud selbst aus, kommen auch keine Alarme.

---

## 12. Pakete und Preise (Stand: Vorschlag, nicht final)

Alle Preise netto zzgl. MwSt. **Ein Vorgang** = eine neue Kundenmail aus einem der Bereiche; Rückfragen und Kundenantworten zählen nicht extra. Jedes Paket inklusive **14 Tage Testlauf**.

### 12.1 Aktueller Vorschlag „Komplett“ (neuester Stand vom 01.11.2026, so im Angebots-PDF)

Alle Bereiche (Angebotsanfrage, Bestellung, Terminanfrage) in jedem Paket enthalten.

| | **Basis** | **Business** (empfohlen) | **Premium** | **Individuell** |
|---|---|---|---|---|
| Für | kleine Betriebe | die meisten Betriebe | hohes Volumen, mehrere Postfächer | sehr hohes Volumen, eigene Abläufe |
| Monatlich | 249 € | 549 € | 949 € | auf Anfrage |
| Einrichtung einmalig | 2.490 € | 2.990 € | 4.990 € | auf Anfrage |
| Neue Vorgänge/Monat | 150 (+15 Puffer) | 400 (+40 Puffer) | 1.000 (+100 Puffer) | nach Bedarf |
| Postfächer / Freigeber | 1 / bis 3 | 1 / bis 10 | bis 3 / unbegrenzt | nach Bedarf |
| Sprachen der Rückfragen | Deutsch | Deutsch + Englisch | Deutsch, Englisch + 1 weitere | nach Bedarf |
| Regeln je Bereich | 10 (bei Einrichtung festgelegt) | 15 | beliebig | beliebig |
| Regeln selbst pflegen (Google Sheet) | – | ja | ja | ja |
| Berichte | – | Tägliche Übersicht + Monatsbericht | Monatsbericht + Gespräch pro Quartal | – |
| Anpassungen | 1 pro Jahr | 4 pro Jahr | unbegrenzt (fair use) | – |
| Extra | – | – | – | eigene Vorgangsarten und Abläufe |

### 12.2 Alternativer Entwurf „Bereiche einzeln“ (31.10./01.11.2026)

Paket mit enthaltenen Bereichen, weitere Bereiche zubuchbar.

| | Basis | Business | Premium |
|---|---|---|---|
| Monatlich / Einrichtung | 249 € / 1.990 € | 549 € / 2.990 € | 949 € / 4.990 € |
| Enthaltene Bereiche | 1 nach Wahl | 2 nach Wahl | alle 3 |

Zusatzbereiche (wenn nicht enthalten): Angebotsanfrage 890 € einmalig + 49 €/Monat · Bestellung 690 € + 49 €/Monat · Terminanfrage 390 € + 49 €/Monat.
Beispiele: Business mit allen 3 Bereichen = 3.380 € einmalig + 598 €/Monat; Basis mit 2 Bereichen = 2.680 € + 298 €/Monat.

### 12.3 Alternativer Entwurf „Baukasten“ (01.11.2026)

Grundpreis nach Volumen + gewählte Bereiche (mindestens einer).

| | Basis | Business | Premium |
|---|---|---|---|
| Grundpreis monatlich / Einrichtung | 199 € / 1.190 € | 449 € / 1.690 € | 799 € / 3.290 € |

Bereiche: Angebotsanfrage 790 € einmalig + 59 €/Monat · Bestellung 590 € + 49 €/Monat · Terminanfrage 290 € + 29 €/Monat.

### 12.4 Offene Preisfragen

- **Reklamation** ist inzwischen als 4. Bereich eingebaut, aber in keinem Preisentwurf enthalten (in 12.2/12.3 nur als „eigener Bereich“ im Paket Individuell). Offen: in jedem Paket enthalten oder eigener Preis?
- Technisch ist der **Baukasten (Bereiche je Kunde ein/aus)** umgesetzt; der aktuelle Preisvorschlag 12.1 rechnet dagegen mit „alles inklusive“. Entscheidung offen, welches Modell gilt.
- Volumenpuffer, Überschreitung (Preis pro zusätzlichem Vorgang) und Vertragslaufzeit sind nicht festgelegt.
- Pilotkonditionen (z. B. Rabatt für den ersten Kunden) sind nicht festgelegt.

---

## 13. Ideen / mögliche Erweiterungen (nicht umgesetzt)

- Weitere Bereiche: Stornierung mit Bestätigungsknopf, Änderung einer Bestellung, Termin verschieben/absagen, Retoure, Rückrufbitte, Transportschaden.
- Zweites Produkt: **Angebots-Agent** (erstellt aus vollständigen Anfragen einen Angebotsentwurf nach Preisliste, mit Freigabe) oder **Auftragsbestätigungs-Abgleich** im Einkauf.
- Text-Übersicht der Regeln für Kunden, E-Mail-Versand der Tagesübersicht.
