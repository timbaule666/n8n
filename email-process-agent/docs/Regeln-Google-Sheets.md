# Kunden-Regeln in Google Sheets

Kunden pflegen ihre Regeln selbst in einem Google Sheet. Einmal täglich um 06:20 Uhr prüft „EPA-09 Regeln aus Google Sheets“ das Sheet und übernimmt die Änderungen (sparsam bei den n8n-Ausführungen). Für sofortige Übernahme den Workflow manuell starten.

## Was der Kunde ändern kann

Der **Reiter „Allgemein“** hat eine Zeile je Einstellung und die Spalten Einstellung, Wert und Erklärung:

| Bereich | Einstellungen |
|---|---|
| Texte | Anrede, Sprache, Signatur, KI-Hinweis, je Fremdsprache Signatur und KI-Hinweis, z. B. „Signatur (en)“ |
| Fristen | Antwortfrist, Frist nur in Geschäftszeiten, maximale Rückfrage-Runden, Erinnerungen, Freigabe-Erinnerung, Gültigkeit der Freigabe-Links |
| Zeiten | Arbeitstage (z. B. „Mo, Di, Mi, Do, Fr“ oder „Mo-Fr“), Geschäftszeit von und bis, Bundesland für Feiertage, zusätzliche freie Tage (TT.MM.JJJJ) |
| Absender | „Absender immer prüfen“, „Absender ignorieren“ (Adressen oder @domain.de, durch Komma getrennt) |
| Postfach | Ordner für aussortierte Mails. Leer heißt: Die Mails bleiben im Posteingang. Mails werden nie gelöscht. |
| Outlook-Markierungen | Name der grünen Markierung „bereit“ (alle Angaben da), der roten „Rückfrage“ (Rückfrage wartet auf Freigabe), der gelben „wartet“ (Rückfrage verschickt, Antwort des Kunden steht aus) und der blauen „erledigt“ (in Teams auf „Erledigt“ gedrückt). Leer heißt: keine Markierung. |
| Datenschutz | Aufbewahrung der Daten in Tagen |

**Aufbau des Kunden-Sheets** (seit 16.11.2026):
- **Einstellungen:** eine Zeile je Einstellung (siehe oben), am Ende Signatur und KI-Hinweis je Fremdsprache.
- **Bereiche:** je Bereich (Angebote, Bestellungen, Termine, Reklamationen) eine Kopfzeile mit gebucht Ja/Nein (nur Info, die Freischaltung ändert IPS), darunter die Angaben mit den Spalten Angabe, Pflicht (ja/nein), Rückfrage-Text, je Fremdsprache „Rückfrage-Text (en)“ und Kennung (nicht ändern).
- Der Kunde ändert Pflicht und Rückfrage-Texte. Typ, Hinweis für die KI, Prüfregeln und Reihenfolge pflegt IPS in der Data Table; neue Angaben legt IPS an. Gelöschte Zeilen ändern nichts.
- **Status:** Ergebnis des letzten Abgleichs und die gebuchten Bereiche.

**Älterer Aufbau** („Allgemein“ und „Pflichtfelder“ mit allen Spalten) wird weiter gelesen.

Neue Zeilen legen ein neues Feld an.

**Nicht im Sheet** (nur der Betreiber ändert das):
- Postfach, Teams-Kanal, Freigeber und Vertreter
- KI-Modell und Prompt-Versionen, Konfidenz-Schwelle
- Anhang-Grenzen, Zeitzone

Diese Einstellungen betreffen Sicherheit oder Technik. Wer das Sheet bearbeiten darf, soll sich nicht selbst als Freigeber eintragen können.

## Sicherheit beim Übernehmen

- **Erst prüfen, dann übernehmen:** Vor dem Übernehmen wird die komplette neue Config geprüft, mit derselben Prüfung wie beim Laden der Config (`src/configValidator.js`).
- **Ein Fehler stoppt alles:** Bei einem einzigen Fehler wird nichts übernommen, und der Agent arbeitet mit den bisherigen Regeln weiter. Die Fehler stehen im **Reiter „Status“**, verständlich formuliert, z. B. „Antwortfrist Kunde (Stunden): "zwei Tage" ist keine Zahl“.
- **Meldung an den Kanal:** Der Kanal wird informiert, wenn Regeln übernommen wurden oder ein **neuer** Fehler auftritt. Derselbe Fehler wird nur einmal gemeldet.
- **Nichts wird gelöscht:** Fehlt ein Pflichtfeld im Sheet, wird es nur deaktiviert.
- **Protokoll:** Jede Übernahme steht im Audit-Log (Typ SYSTEM, mit Liste der Änderungen).
- **Mail-Inhalte gehen nie ins Sheet:** Das Sheet enthält nur Regeln.

## Einrichten

1. Google-Sheets-Credential in n8n anlegen und in „EPA SW Regeln abgleichen“ und „EPA-10 Regel-Sheet anlegen“ zuweisen. Das macht der Deploy-Helfer.
2. „EPA-10 Regel-Sheet anlegen“ mit `{"kunde_id": "<kürzel>"}` aufrufen.
   - Das Sheet wird aus der aktuellen Config erzeugt, und die Sheet-ID landet in `config_sheet`.
   - Ein vorhandenes Sheet wird nie überschrieben.
3. Das Sheet in Google Drive für die Personen des Kunden freigeben, die Regeln ändern dürfen (Bearbeiten).
4. „EPA-09 Regeln aus Google Sheets“ veröffentlichen. Mit `{"kunde_id": "<kürzel>"}` als Aufruf gleicht er sofort ab.

Ein **vorhandenes Sheet** anbinden: Die Sheet-ID (der Teil der URL zwischen `/d/` und `/edit`) in `config_sheet` eintragen. Das Sheet braucht den Aufbau aus EPA-10 („Einstellungen“, „Bereiche“, „Status“; oder den älteren Aufbau mit „Allgemein“ und „Pflichtfelder“). Das Google-Konto des Credentials braucht Bearbeitungsrechte, damit der Status geschrieben werden kann.

## Grenzen

- **Übernahme einmal täglich (06:20 Uhr):** Änderungen greifen erst nach dem nächsten Lauf, bei manuellem Aufruf von EPA-09 sofort.
- **Vorgangsarten** (welche Bereiche ein Kunde hat, z. B. Reklamation) stehen nicht im Sheet; sie schaltet der Betreiber frei. Pflicht und Rückfrage-Texte der Angaben pflegt der Kunde im Reiter „Bereiche“.
- **Gleichzeitiges Ändern im Sheet und in der Data Table:** Für die Einstellungen aus dem Sheet gewinnt das Sheet.
- **Excel:** Eine Excel-Datei in OneDrive oder SharePoint wäre über Microsoft Graph ähnlich möglich, ist aber nicht gebaut.
- **Postgres:** Nur die Data-Table-Variante gleicht ab. Die Postgres-Variante hat nur die Spalte `config_sheet` (Migration 005).
