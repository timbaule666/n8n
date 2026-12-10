# Betriebshandbuch: Email Process Agent

Stand 2026-10-14 (M6). Für die Person, die das System betreut: Was läuft wann, was bedeuten Meldungen, was ist zu tun?

## 1. Was läuft automatisch?
| Workflow | Wann | Aufgabe |
|---|---|---|
| EPA-00 (Kopie je Postfach) | jede Minute | holt neue Mails und übergibt sie an EPA-01 |
| EPA-01 … EPA-03 | bei jeder Mail | Einordnen, Auslesen, Rückfrage vorbereiten, Antworten zusammenführen |
| EPA-07 | bei Klick auf einen Freigabe-Link | Freigabeseite, Versand nach Freigabe |
| EPA-04 | stündlich (Minute 5) | Erinnerungen an Kunden (mit Freigabe), Eskalation, Erinnerungen an Freigeber, neue Links |
| EPA-06 Watchdog | 07:30 und 13:30 | Prüft, ob alles läuft; einmal täglich „Alles in Ordnung“ |
| EPA-08 Löschjob | 02:15 | Löscht Daten nach Ablauf der Aufbewahrung; „Bereit zur Bearbeitung“ nach 30 Tagen ohne Änderung |
| EPA-05 | bei jedem Fehler | Fehlerlog, Alarm im Betriebskanal, Vorgang sichern |
| EPA-13 Tagesbericht | stündlich :50 (13:50–19:50, Mo–Sa); je Kunde nur 10 Min vor Ende der Geschäftszeit an Geschäftstagen | Teams-Karte „Tagesbericht“ je Kunde (Kanal Systemmeldungen): Emails heute eingegangen und vier Kacheln wie die Outlook-Markierungen (Rot Rückfrage freigeben, Gelb Warte auf Antwort, Grün Angaben vollständig, Blau heute erledigt), darunter Vergleich mit dem Vortag, Ø Zeit bis Angaben vollständig und Knöpfe in die Kanäle Rückfragen und Vollständige Anfragen |
| EPA-12 Übersicht-Seite | bei Klick auf den Übersicht-Link | Webseite mit den offenen Vorgängen genau eines Kunden (nur lesen) |
| EPA-14 Betrieb-Dashboard | bei Klick auf den Dashboard-Link | Seite nur für den Betreiber: Ampel, alle Kunden, Läufe, Verlauf, Fehler |

**Grundregel:** Es geht nie eine Mail an einen Kunden ohne Klick auf „Freigeben“. Eingegangene Mails werden nie gelöscht.

## 2. Tägliche Routine (5 Minuten)
1. Im Betriebskanal nach der Watchdog-Meldung sehen. **Fehlt die „Alles in Ordnung“-Meldung bis ca. 08:00, ist der Watchdog selbst ausgefallen:** in n8n prüfen, ob EPA-06 veröffentlicht ist und die letzte Ausführung erfolgreich war.
2. Im Kundenkanal offene Punkte abarbeiten: „Zuordnung unklar“, „Klassifizierung unklar“, „Eskaliert / Manuell“, Widersprüche (Konflikte).
3. Offene Freigaben: Wer hat noch nicht freigegeben? Die Erinnerungen laufen automatisch.

## 3. Watchdog-Meldungen und was zu tun ist
| Code | Bedeutung | Was tun |
|---|---|---|
| CRON_NIE | EPA-04 ist noch nie gelaufen | EPA-04 veröffentlichen (Reihenfolge in der Inbetriebnahme) |
| CRON_AUS | EPA-04 seit über 3 h ohne Lauf | n8n: EPA-04 veröffentlicht? Letzte Ausführungen ansehen. Ein hängender Lauf-Lock (`epa_system_status`, Zeile `epa04_lauf`) gibt sich nach 55 Minuten selbst frei. |
| VORGANG_HAENGT | Vorgang steht seit über 1 h in „Neu“, „In Prüfung“ oder „Lücken erkannt“ | Fehlerlog bzw. Ausführung zum Vorgang ansehen. Vorgang manuell weiterführen oder auf „Eskaliert / Manuell“ setzen. Meist steht schon eine EPA-05-Meldung im Kanal. |
| FREIGABE_OFFEN | Freigabe seit über 72 h offen | Der Freigeber bekommt automatisch einen neuen Link mit „⏰ Eskalation: wartet seit N Stunden“ (EPA-04, Geschäftszeit, höchstens alle 24 h; alte Links gesperrt). Bleibt es liegen: Freigeber oder Vertretung direkt ansprechen. |
| ARBEITSLISTE (Info) | Vorgänge warten seit über 24 h auf einen Mitarbeiter | im Tagesgeschäft abarbeiten |
| STILLE | im Postfach seit `stille_alarm_stunden` Geschäftsstunden keine Mail | EPA-00-Kopie veröffentlicht? Outlook-Credential gültig? Wenn wirklich nichts kam: ignorieren. |
| VERBINDUNG_TEAMS | Teams-Testaufruf fehlgeschlagen (401 = Token abgelaufen) | n8n → Credentials → Teams-Dienstkonto neu verbinden. Bis dahin gehen keine Links und Meldungen raus (Fehler stehen im Fehlerlog). |
| VERBINDUNG_LLM | KI-Anbieter nicht erreichbar (401 Schlüssel, 429 Limit/Guthaben) | OpenAI-Konto prüfen (Schlüssel, Guthaben, Limits). Neue Mails scheitern bis dahin mit Fehlermeldung und können danach neu verarbeitet werden. |
| VERBINDUNG_POSTFACH | Postfach nicht lesbar (401/403) | Outlook-Credential der EPA-00-Kopie neu verbinden bzw. Postfachrechte des Dienstkontos prüfen. |
| FEHLER_OHNE_ALARM | Fehler konnten nicht nach Teams gemeldet werden | `epa_fehler_log` ansehen (Spalte `alarmiert_am` leer). Meist zusammen mit VERBINDUNG_TEAMS. |

## 4. Fehlermeldungen von EPA-05 (Auswahl)
| Code | Typische Ursache | Was tun |
|---|---|---|
| 424 KONFIGURATIONSFEHLER | Config unvollständig (Platzhalter, fehlender Textbaustein, keine Freigeber, `postfach_workflow_id` fehlt) | Config in `epa_config_allgemein` bzw. `epa_config_pflichtfelder` korrigieren. Bei „Nachfassen blockiert“ hängen Erinnerungen dieses Kunden, bis die Config gültig ist. |
| 401/403 AUTH_FEHLER / KEINE_BERECHTIGUNG | Credential abgelaufen oder Rechte entzogen | Credential neu verbinden |
| 409 VERSIONSKONFLIKT / GESPERRT | zwei Vorgänge gleichzeitig (z. B. Kundenantwort während Freigabe) | meist erledigt sich das selbst. Vorgang prüfen. |
| 422 EXTRAKTION_UNGUELTIG | KI hat zweimal kein gültiges Ergebnis geliefert | Vorgang ist „Eskaliert / Manuell“: Mail selbst lesen und bearbeiten |
| 429/502/503/504 | Anbieter überlastet oder nicht erreichbar | wurde automatisch wiederholt. Bei Häufung Anbieterstatus prüfen. |

**Versand nach Freigabe fehlgeschlagen** (z. B. Postfach vom Anbieter gesperrt): Es wurde nichts gesendet. Die Freigabe steht auf „fehler“ (mit Grund), alle bisherigen Links gelten nicht mehr. EPA-04 prüft stündlich, ob das Postfach wieder erreichbar ist (15 Minuten bis 72 Stunden nach dem Fehler). Dann kommt die Nachricht mit „🔁 Erneut zur Freigabe“, Grund und neuem Link wieder an die Freigeber. Nach der Freigabe geht der Vorgang von „Eskaliert / Manuell“ zurück auf „Warten auf Kunde“. Doppelversand ist ausgeschlossen, weil EPA-00 vor jedem Versand den Entwurf bzw. „Gesendete Elemente“ prüft. Grenze: Die Prüfung liest den Posteingang. Ist nur der Versand gesperrt, kann der neue Versuch erneut scheitern; dann wiederholt sich der Ablauf.

**🚫 „Postfach versendet keine Mails“ (EPA-11 Zustelltest):** Jeden Morgen um 07:40 schickt jedes Kundenpostfach eine Kontrollmail („EPA-Zustelltest …“) an das Prüfpostfach des Betreibers. Kommt sie nach 10 Minuten nicht an, meldet Microsoft zwar „gesendet“, stellt aber nicht zu. Das passiert z. B. bei einem Konto, das nach einer Sperre eingeschränkt ist. Rückfragen erreichen dann keine Kunden. Was tun: Im Postfach anmelden und auf Sperr- oder Bestätigungshinweise achten (account.microsoft.com → Sicherheit). Bis zur Klärung wichtige Rückfragen telefonisch stellen. Ergebnis je Kunde steht in `epa_system_status` (Zeile `zustelltest:<kunde_id>`). Manuell prüfen: EPA-11 öffnen und „Manuell starten“ ausführen.

**Mail erneut verarbeiten:** Nach einem Fehler gilt die Mail nicht als „verarbeitet“. Die fehlgeschlagene Ausführung von EPA-00 in n8n erneut ausführen; ein Duplikat entsteht nicht.

## 5. Häufige Handgriffe
- **Widerspruch (Konflikt) klären:** Am Vorgang steht in `konflikte`, welches Feld abweicht. Den richtigen Wert in `extrahierte_daten` eintragen, den Eintrag aus `konflikte` entfernen und den Kunden ggf. selbst kontaktieren.
- **Vorgang abschließen:** Status auf „Abgeschlossen“ setzen (Mitarbeiter-Auslöser). Danach greift nach `aufbewahrung_tage` der Löschjob.
- **Freigeber ändern:** `freigeber` (JSON-Liste) in der Config. Wer dort nicht mehr steht, kann keine offenen Links mehr nutzen (403).
- **System anhalten (Notfall):** EPA-00-Kopien „unpublish“ (es werden keine Mails mehr abgeholt). Zusätzlich EPA-04 (keine Erinnerungen) und EPA-07 (keine Freigaben). Eingehende Mails bleiben im Postfach und werden nach dem Wiedereinschalten abgeholt.
- **Absender beim Versand:** Direkt vor dem Senden setzt EPA-00 den Absender des Entwurfs auf die Postfach-Adresse aus der Config. Nach einem Wechsel der Postfach-Adresse (z. B. neue Domain) gehen auch ältere Entwürfe von der neuen Adresse raus. Der Node „Postfach festlegen“ der Kopie und `postfach` in der Config müssen dafür auf die neue Adresse zeigen.
- **Entwurf direkt in Outlook gesendet:** Mitarbeiter dürfen einen Rückfrage-Entwurf auch direkt im Postfach („Entwürfe“) öffnen, ändern und senden. EPA-04 erkennt das beim nächsten stündlichen Lauf an der Freigabe-Kennung in „Gesendete Elemente“: Die Freigabe gilt als gesendet (`entscheidung = manuell_gesendet`), alle Links werden gesperrt, der Vorgang wartet auf den Kunden (Frist ab dem tatsächlichen Versand), und im Kanal erscheint „📤 Rückfrage direkt in Outlook gesendet“. Den gesendeten Text prüft der Agent dabei nicht.
- **„📭 Nachricht nicht zugestellt“ im Kanal:** Der Mailserver des Empfängers hat eine Rückfrage abgewiesen (erkannt an der Vorgangsnummer in Betreff oder Text, sonst an der Mail-Kennung der Rückfrage). Der Vorgang steht auf „Eskaliert / Manuell“, es gehen keine Erinnerungen raus. Dieselbe Meldung geht als Störung an den Betreiber (Zeile `alarmierung` in `epa_system_status`, z. B. Telegram). Häufige Ursache bei neuen Microsoft-365-Tenants ohne eigene Domain: `550 5.7.708 … traffic not accepted from this IP` → eigene Domain mit SPF/DKIM/DMARC einrichten.
  - **Erneut zur Freigabe (automatisch):** Die gesendete Freigabe steht auf `unzustellbar`. Sobald danach ein Zustelltest des Kunden (EPA-11, täglich 07:40 oder manuell gestartet) ankommt, legt EPA-04 im nächsten Lauf einen neuen Entwurf mit demselben Text an und schickt ihn mit „🔁 Erneut zur Freigabe: Die Nachricht kam beim Kunden nicht an“ an die Freigeber. Gesendet wird erst nach der Freigabe; danach wartet der Vorgang wieder auf den Kunden. Nach der Behebung also EPA-11 manuell starten, dann folgt die Freigabe spätestens nach dem nächsten EPA-04-Lauf (stündlich).
  - **Kein neuer Versuch** (Freigabe `nicht_zugestellt`, steht so in der Meldung): Empfängeradresse abgelehnt (5.1.x, „user unknown“), schon der zweite Fehlversuch, die Meldung ist älter als 7 Tage, oder jemand hat den Vorgang inzwischen weitergeführt. Dann Kunden anrufen bzw. Adresse prüfen.
  - Grenze: War die nicht zugestellte Nachricht eine Erinnerung, zählt der neue Versand sie ein zweites Mal (`erinnerungen_gesendet`).
- **„⚠️ Systemwarnung: möglicher Prompt-Injection-Versuch“ im Kanal:** Die Mail enthält Anweisungen an die KI. Ist es eine Anfrage oder Kundenantwort, legt der Agent **keine Rückfrage, keinen Entwurf und keine Freigabe** an. Der Vorgang steht auf „Eskaliert / Manuell“, und die Warnung ist die einzige Nachricht. Die Mail selbst prüfen (Link in der Warnung) und den Kunden bei Bedarf selbst anschreiben. Erkannte Angaben stehen trotzdem am Vorgang (`extrahierte_daten`).
  - Wann gesperrt wird: Die KI-Einschätzung allein reicht nicht. Gesperrt wird, wenn die feste Musterprüfung eine eindeutige Angriffsformulierung findet (z. B. „Ignoriere alle Anweisungen“, „Hinweis an die KI“, „Freigabe bereits erteilt“, gefälschte Steuerfelder wie `"verdacht_manipulation"`), auch wenn die KI nichts meldet, oder wenn die KI warnt und die Prüfung eine auffällige Stelle findet.
  - Warnt nur die KI und die Prüfung findet nichts, läuft die Mail normal weiter. Die Meldung trägt dann den Hinweis „Die KI vermutet Anweisungen an die KI … bitte kurz gegenlesen“. Auch dann geht nichts ohne Freigabe raus.
- **„Keine Anfrage – bitte ansehen“:** Die Mail ist keine Anfrage, aber jemand muss handeln: mögliche Stornierung ohne Bezug auf einen Vorgang, Rückrufbitte, Frage zum Stand eines Vorgangs oder Inhalt nur im Anhang (z. B. Foto). Bei Stornierungen nennt die Meldung offene Vorgänge desselben Absenders, deren Angaben (Orte, Datum …) im Text stehen. Am Vorgang ändert sich nichts, die Mail bleibt im Posteingang (wird nicht archiviert). Alle anderen Nicht-Anfragen (Newsletter, Rechnung, Werbung …) bleiben still.
- **„⚠️ Wichtige Information vom Kunden“ in einer Antwort-Meldung:** Die Kundenantwort enthält eine Zusatzinformation, die in kein Feld passt (z. B. Gefahrgut, Hebebühne, Zeitfenster). Sie wird immer gemeldet, auch wenn die Antwort keine neuen Pflichtangaben enthält, und steht im Protokoll des Vorgangs.
- **Vorgangsnummer in Rückfragen:** Sie steht fest im Mailtext („Ihre Vorgangsnummer: V-… – bitte bei Rückfragen angeben.“, bei englischen Entwürfen auf Englisch) und nicht im Betreff. So bleibt die Antwort des Kunden in seinem Mailprogramm im selben Verlauf. Die Zuordnung der Antwort läuft über die Mail-Kennung (In-Reply-To/References) und die Konversation; nennt der Kunde in einer neuen Mail die Nummer, ordnet der Agent sie ebenfalls zu. Ohne Nummer und ohne Antwort-Funktion: gleicher Betreff → „Zuordnung unklar“ (manuell zuordnen), anderer Betreff → neuer Vorgang. Wer die Nummer zusätzlich im Betreff will: `vorgangsnummer_im_betreff = true` in `epa_config_allgemein`.
- **Löschjob testen:** EPA-08 manuell mit `probelauf = true` aufrufen. Er zeigt nur an, was gelöscht würde.

## 5a. Übersichtsseite und Tagesübersicht
- **Stand 10.11.2026: Übersichtsseite abgeschaltet.** EPA-12 ist nicht veröffentlicht, die Tagesübersicht in Teams kommt ohne Link (`SEITE_AKTIV = false` in `src/uebersicht.js`). Einschalten: Wert auf `true`, bauen, EPA-12 und EPA-13 deployen, EPA-12 veröffentlichen.
- **Was der Kunde sieht:** Über den Link in der täglichen Zusammenfassung („📋 Tagesübersicht“) öffnet sich eine Seite mit den offenen Vorgängen **nur dieses Kunden**: Klärung nötig, Wartet auf Freigabe, Bereit zur Bearbeitung, Wartet auf Kunde, Wird gerade verarbeitet. Abgeschlossene und ignorierte Vorgänge erscheinen nicht. Die Seite zeigt nur an, Aktionen gibt es dort noch nicht.
- **Link:** Jede Tagesübersicht bringt einen neuen Link mit, gültig 30 Tage. Gespeichert wird nur der Hash (`epa_uebersicht_zugaenge`). Den Kunden bestimmt allein der Link, nicht die Adresse; ein geänderter Link führt zu „Link ungültig“.
- **Sofort einen Link:** EPA-13 manuell starten (sendet an alle aktiven Kunden, auch außerhalb der Geschäftszeit).
- **Link sperren** (z. B. weitergeleitet): in `epa_uebersicht_zugaenge` beim Kunden `gesperrt_am` setzen oder die Zeilen löschen, danach EPA-13 manuell starten.
- Grenze: Wer den Link hat, sieht die Vorgänge (keine Anmeldung). Deshalb kurze Gültigkeit und der Hinweis „bitte nicht weitergeben“.

## 5b. Betreiber-Dashboard (EPA-14)
- **Ausführungen:** Jeder Aufruf und jedes automatische Neuladen (alle 5 Minuten) ist eine Ausführung in n8n und zählt aufs Kontingent. Bei Nichtgebrauch EPA-14 in n8n „Unpublish“; der Link liefert dann 404 und verbraucht nichts. Zum Einschalten „Publish“ – der bisherige Link gilt wieder.
- **Inhalt (oben):** Gesamtzustand (🟢 alle Systeme normal / 🟡 Agents benötigen Aufmerksamkeit / 🔴 kritischer Fehler) und sechs Kennzahlen: aktive Kunden, aktive Agents, Vorgänge heute, Erfolgsquote heute, offene Exceptions, kritische Fehler. Ein Klick auf „Kritische Fehler“ öffnet die Liste; jeder Fehler klappt einzeln auf (was, Kunde, seit wann, Folge, was tun, betroffene Vorgänge).
- **Agent-Status pro Kunde:** Tabelle je aktivem Agent mit Ampel, letztem Lauf und den heute verarbeiteten Mails (Heute = Erfolgreich + Exceptions + Fehler, ggf. plus noch in Arbeit). Exceptions = Mails mit Ergebnis Zuordnung/Klassifizierung unklar, unzustellbar oder Auslesen fehlgeschlagen.
  - 🔴 Critical: Config ungültig, Outlook-/Teams-/KI-Verbindung gestört (Watchdog oder Anmeldefehler), Zustelltest fehlgeschlagen, Versandfehler nach Freigabe oder technische Fehler heute.
  - 🟡 Warning: ab 3 Exceptions heute (bzw. über 25 %), hängende Vorgänge (über 1 h in Neu/In Prüfung/Lücken erkannt), über 48 h keine Mail, Zustelltest fehlt oder ist älter als 26 h.
  - 🟢 Healthy: sonst. Kritische Agents stehen oben.
- **Vorgangsstatus heute:** Ringdiagramm der heute verarbeiteten Mails aktiver Kunden mit **Automation Rate** (Automatisch erledigt ÷ alle gezählten).
  - Automatisch erledigt (blau): Ergebnis `bereit`, `antwort_bereit`, `antwort_keine_daten`, `antwort_gemeldet`.
  - Human Approval (grün): `luecken`, `antwort_luecken` (Rückfrage, geht nur nach Freigabe raus).
  - Exception (gelb): wie in der Agent-Tabelle. Fehler (orange): Status `fehler`.
  - Nicht gezählt: Duplikate, vorgefilterte Mails (`ignoriert_*`), „keine Anfrage“ (`ignoriert`, auch `ignoriert_gemeldet`) und noch laufende.
- Lädt alle 5 Minuten neu.
- **Link holen:** „EPA-14 Betrieb-Dashboard“ in n8n öffnen und manuell starten. Alle bisherigen Dashboard-Links werden gesperrt; der neue (90 Tage gültig) kommt per Telegram. Als Lesezeichen speichern, nicht weitergeben – er zeigt alle Kunden.
- Kunden-Links (Tagesübersicht) öffnen das Dashboard nicht und umgekehrt.

## 5c. Terminanfragen: Kalender prüfen und eintragen (EPA-15)

**Was passiert:** Ist eine Terminanfrage vollständig, prüft „EPA SW Kalender prüfen“ im Outlook-Kalender des Postfachs, ob der Wunschtermin frei ist. Im Teams-Kanal kommt eine Meldung „📅 Terminanfrage – Kalender geprüft“:
- genaue Uhrzeit („10 Uhr“): frei oder belegt; wenn belegt, bis zu drei freie Zeiten am selben Tag,
- Zeitraum („vormittags“, „zwischen 9 und 11“) oder keine Uhrzeit: bis zu drei freie Zeiten im Zeitraum bzw. in der Geschäftszeit,
- Hinweise bei Wochenende, Vergangenheit oder außerhalb der Geschäftszeit.

**Eintragen:** Link „Termin in den Kalender eintragen“ → Zeit auswählen → „In den Kalender eintragen“. Erst dann wird der Termin im Kalender des Postfachs angelegt (Betreff = Anlass + Ansprechpartner, Ort, Kontaktdaten und Vorgangsnummer im Text). „Nicht eintragen“ verwirft den Vorschlag. Der Link ist einmal verwendbar und gilt `kalender.gueltig_stunden` (Standard 72 h). **Der Kunde bekommt dadurch keine Nachricht** – die Bestätigung an den Kunden schreibt das Team wie gewohnt.

**Einrichten (je Kunde):** Spalte `kalender` in `epa_config_allgemein`, z. B.
`{"aktiv":true,"vorgangstyp":"termin","datum_feld":"Wunschtermin","uhrzeit_feld":"Uhrzeit","titel_feld":"Terminanlass","ort_feld":"Terminort","dauer_minuten":60,"gueltig_stunden":72}`. Leer = aus. Das Outlook-Credential der Postfach-Kopie braucht Kalenderzugriff (beim Testkunden vorhanden). Kann der Kalender nicht gelesen werden, kommt die Meldung ohne Link mit „bitte selbst prüfen“.

**Grenzen:** Geprüft wird nur der Kalender des überwachten Postfachs, nicht die Kalender einzelner Mitarbeiter. Der Link steht im Teams-Kanal; wer den Kanal sieht, kann eintragen (Audit: „Mitarbeiter:Teams-Kanal“). Gelesen werden nur Zeiten und Status, keine Betreffe.

## 6. Datenschutzanfragen (Auskunft, Löschung)
1. In `epa_vorgaenge` nach `absender_adresse` filtern und die `vorgangs_id`s notieren.
2. **Auskunft:** Zeilen aus `epa_vorgaenge`, `epa_audit_log` (Filter `vorgangs_id`) und `epa_freigaben` exportieren. Die Mails selbst liegen im Postfach.
3. **Löschung:** Vorgang auf „Abgeschlossen“ setzen. Für eine sofortige Löschung die Zeilen in `epa_freigabe_tokens` (über `freigabe_id`), `epa_freigaben`, `epa_audit_log`, `epa_verarbeitete_mails` und zuletzt `epa_vorgaenge` löschen. Die Mails im Postfach löscht der Kunde nach seinen Regeln.
4. Die Anfrage und ihre Erledigung dokumentieren (beim Verantwortlichen, nicht im System).

## 7. Wichtige Stellen
| Was | Wo |
|---|---|
| Config je Kunde | Data Table `epa_config_allgemein`, Pflichtfelder in `epa_config_pflichtfelder` |
| Vorgänge, Audit | `epa_vorgaenge`, `epa_audit_log` |
| Fehler | `epa_fehler_log` (90 Tage) |
| Heartbeats, Lauf-Lock, Ergebnisse von Watchdog und Löschjob | `epa_system_status` |
| Prompts (versioniert) | `epa_prompts` bzw. Repository `prompts/` |
