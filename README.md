# Oche – Dart-Training mit Kamera-Erkennung

Eine Web-App für iPhone und iPad. Sie erkennt per Kamera, wo deine Pfeile stecken, und zählt mit.
Spielmodi: 501, 301 (Double Out an oder aus) und Around the Clock. Gegner: Menschen und Bots (Anfänger, Fortgeschritten, Profi).

## 1. Online stellen (einmalig)

Die Kamera funktioniert in Safari nur über eine sichere Adresse (https://). Eine Datei vom Handy zu öffnen reicht nicht.
Lege den Ordner deshalb bei einem kostenlosen Hoster ab. Zwei Wege (die Oberflächen der Anbieter ändern sich gelegentlich):

**GitHub Pages**
1. Konto bei github.com anlegen und ein neues Repository erstellen (öffentlich).
2. „Add file → Upload files“: alle Dateien aus diesem Ordner hochladen (index.html, darts-core.js, sw.js, manifest.webmanifest, die drei Icons).
3. In den Repository-Einstellungen unter „Pages“ den Branch `main` mit Ordner `/ (root)` auswählen.
4. Nach ein bis zwei Minuten ist die App unter `https://DEINNAME.github.io/REPONAME/` erreichbar.

**Netlify**: Auf app.netlify.com den Ordner in „Deploy manually“ ziehen. Du bekommst sofort eine https-Adresse. Ohne Konto kann sie ablaufen.

## 2. Auf dem iPhone/iPad installieren

1. Adresse in Safari öffnen.
2. Teilen-Symbol, dann „Zum Home-Bildschirm“.
3. Danach startet Oche wie eine normale App und läuft nach dem ersten Laden auch ohne Internet.
4. Beim ersten Start die Kamera erlauben. Falls iOS bei jedem Start erneut fragt, ist das ein iOS-Verhalten.

## 3. Aufbau der Kamera

- Gerät fest neben der Scheibe aufstellen (Stativ, Ständer, Halterung), schräg von der Seite. Es darf sich nach der Einrichtung nicht mehr bewegen.
- Die Scheibe soll mindestens die Hälfte der Bildbreite füllen. Die Pfeile müssen von der Seite sichtbar sein.
- Gleichmäßiges Licht, keine starken Schatten oder Spiegelungen auf der Scheibe.
- Zum Start dürfen keine Pfeile in der Scheibe stecken.

**Anzeige:** Steht das Gerät als Kamera neben der Scheibe, zeigt sein Display meist vom Werfer weg. Deshalb sagt Oche jeden Treffer und die Punkte an (im Menü abschaltbar). Zusätzlich kannst du den Bildschirm per AirPlay auf einen Fernseher spiegeln.

## 4. Kamera einrichten (einmal pro Aufstellung)

Tippe vier Punkte an, jeweils am äußeren Rand des Doppelrings auf dem Draht zwischen zwei Feldern:

1. 20 / 1 (oben)
2. 6 / 13 (rechts)
3. 3 / 19 (unten)
4. 11 / 14 (links)

Danach legt die App ein Raster über die Scheibe. Es soll genau auf Ringen und Drähten liegen. Punkte lassen sich antippen und mit Lupe oder Pfeiltasten nachjustieren. Die Punkte werden gespeichert. Steht die Kamera beim nächsten Mal wieder genau gleich, genügt ein Blick auf das Raster.

## 5. Beim Spielen

- Nach jedem Wurf wartet die App auf ein ruhiges Bild, erkennt den neuen Pfeil und zeigt Feld und Punkte an.
- Nach der dritten Aufnahme erkennt sie das Ziehen der Pfeile von selbst. Klappt das einmal nicht, tippe auf „Pfeile entfernt“.
- Falsch erkannt? Tippe auf das Feld unter dem Spielstand und wähle das richtige. „Rückgängig“ nimmt den letzten Pfeil zurück.
- Wirft ein Pfeil nicht ins Feld oder fällt heraus, tippe auf „Daneben (0)“.
- Menü: Empfindlichkeit, Ton, Ansage, Kamera neu einrichten, Referenzbild neu aufnehmen.

## Grenzen

- Die Erkennung wurde mit simulierten Kamerabildern geprüft, nicht mit einer echten Scheibe. In der Simulation liegt die Abweichung bei 1 bis 3 mm. Mit echter Kamera, Licht und Pfeilen kann sie größer sein. Der Regler „Empfindlichkeit“ im Menü hilft bei Rauschen oder zu schwacher Erkennung.
- Pfeile direkt am Draht werden öfter dem Nachbarfeld zugeordnet. Verdeckt ein Pfeil einen anderen von der Kamera aus, kann die Erkennung scheitern. Dafür gibt es die Korrektur per Tipp.
- Robin Hood (Pfeil trifft Pfeil) und Pfeile, die den Nachbarpfeil verschieben, werden nicht sicher erkannt.
- Bots werfen simuliert. Ihr Dreier-Schnitt liegt etwa bei 30 (Anfänger), 52 (Fortgeschritten) und 77 (Profi).
