# Handwerk-Agent – Architektur (festgelegt)

Neues Projekt, komplett neu aufgebaut. Funktionsumfang wird separat geplant; dieser Aufbau ist verbindlich.

## Grundprinzip: Config-driven, eigener Workflow je Kunde

- **Eine Vorlage, viele Kopien.** Alle Kunden-Workflows sind Node für Node identisch.
  Unterschiede je Kopie nur:
  1. das Feld `kunde_id` im ersten Node „Einstellungen“
  2. die Zugänge (n8n-Credentials) des Kunden: Outlook, Teams, KI
- **Config immer aus dem zentralen Google Sheet.** Jeder Lauf liest zuerst das Sheet und nimmt
  den Abschnitt seiner `kunde_id` plus die Regeln seines Gewerks. Nichts Kundenspezifisches
  (Firmenname, Postfach, Teams-Kanal, Fristen, Pflichtangaben, Kategorien, Texte) steht im Workflow.
- **Eigene Zeitpläne je Kopie.** Kein zentraler Startpunkt: fällt eine Kopie aus, laufen die anderen weiter.
- **Ein gemeinsamer Fehler-Workflow.** Alle Kopien verweisen in den Einstellungen darauf;
  der Alarm nennt Kunde (erste Zeile), Node, Fehler und Ausführungs-ID.
- **Abschalten im Sheet:** `Aktiv: nein` → die Kopie beendet sich sofort.

```
Google Sheet (zentral)                  n8n
┌──────────────────────┐        ┌───────────────────────────────┐
│ Regeln (je Gewerk)   │◄───────┤ Agent – <Kunde A>             │
│ Kunden (je Kunde)    │        │  Zeitplan → Einstellungen     │
└──────────────────────┘        │  (kunde_id) → Config → Logik  │
          ▲                     └───────────────────────────────┘
          └─────────────────────┤ Agent – <Kunde B> …           │
        Fehler aller Kopien → gemeinsamer Fehler-Workflow → Alarm
```

## Updates verteilen

- Die Vorlage liegt versioniert im Repo (Workflow-Quelle + Logik-Module + Tests).
- Ein Verteil-Werkzeug ersetzt in jeder Kopie die Nodes durch die neue Version;
  `kunde_id` und Zugänge des Kunden bleiben erhalten.
- Reihenfolge: zuerst Testkunde, dann alle anderen.

## Neuen Kunden anlegen (≈ 15 Minuten)

1. Abschnitt für den Kunden im Sheet anlegen
2. Vorlage duplizieren, `kunde_id` eintragen
3. Zugänge des Kunden setzen
4. Fehler-Workflow in den Einstellungen wählen
5. Testmail schicken, Workflow aktivieren

## Feste Regeln

- Keine echten Secrets in Dateien; Zugänge nur als n8n-Credentials.
- Es wird nie ohne Freigabe gesendet – nur Entwürfe.
- KI ohne Tools; Mailinhalt gilt als nicht vertrauenswürdig.
- Keine personenbezogenen Daten in Logs.
