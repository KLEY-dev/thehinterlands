# HinterLands Cloud — eksperymentalny port iOS

Wersja testowa 106 została skompilowana dla iPhoneOS ARM64 (SDK 26.5, RoboVM 2.3.27). Sprawdzono strukturę IPA, typ programu i zgodność wszystkich 106 plików zasobów z APK. Nie testowano uruchomienia na iPhonie. IPA wymaga podpisania. Projekt nie wysyła plików do App Store ani TestFlight.

## Paczka dla Maca

1. Rozpakuj cały ZIP, zachowując sąsiednie foldery `ios` i `mod`. Paczka zawiera już `ios/portable/game.jar` i zasoby. Nie potrzebujesz SDK Androida ani oryginalnego APK.
2. Potrzebne są: Mac, pełny Xcode z SDK iPhoneOS (uruchom Xcode po instalacji), JDK 17 i Gradle 8.x, np. 8.10.2 w PATH. Pierwsza kompilacja pobierze zależności z Maven Central.
3. W Terminalu przejdź do rozpakowanego katalogu `Hinterlands-iOS` i wykonaj `bash ios/build-mac.sh`. W przypadku błędu sprawdź `ios/build-ios.log`, zwłaszcza pierwsze `Caused by:`. Przed udostępnieniem logu usuń prywatne ścieżki i dane konta.
4. Jeśli kompilacja się powiedzie, skrypt wypisze ścieżkę do niepodpisanego IPA w `ios/build/robovm`. Taki plik wymaga jeszcze podpisania na własne urządzenie, np. przez AltStore lub Sideloadly. Samo pobranie na iPhone'a nie instaluje aplikacji. Zachowaj ten sam identyfikator i kontekst podpisu dla dostępu do loginu z Keychain.
5. Na urządzeniu sprawdź kolejno start, skalę obrazu i dotyk, tworzenie postaci, zapis i ponowne otwarcie świata offline, klawiaturę, dźwięk oraz połączenie `Multiplayer → Server Lists → HinterLands Cloud`. Pierwszy test wykonaj na nowej postaci. Nie usuwaj poprzedniej instalacji Androida.

## Co przeniesiono i czego jeszcze nie zweryfikowano

`prepare.py` używa dostarczonego APK 0.449 i istniejących poprawek Cloud-4. Odtwarza klasy gry, sieci, fizyki, UI i biblioteki Java, pomijając aktywności oraz biblioteki natywne Androida. `IOSLauncher` uruchamia oryginalny `Game` w trybie iOS przez libGDX/RoboVM. Zależności graficzne, FreeType i Box2D mają korzystać z wersji iOS. Projekt nie zawiera podpisu, profilu ani sekretów serwera.

Test JVM używa zastępczych usług systemowych i pustej klasy SpriteBatch zamiast GPU. Wykonuje `Game.create()`, konstruuje zwierzęta i testuje logowanie z kluczem tymczasowym oraz pakiety lokalnego Workera. Nie sprawdza renderowania, kompilatora AOT, TLS na telefonie, Keychain, zapisu na iOS ani działania menu. `test/` i `test-api.jar` nie wchodzą do aplikacji.

Projekt zakłada **nowe konto** zapisane w Keychain. Nie ma importu `.hlb` ani odzyskiwania konta Androida. Google Play, Android Bluetooth/Wi‑Fi Direct, reklamy i część funkcji specyficznych dla Androida nie są przeniesione. Zgodność binarna starszej wersji libGDX i Kryo z aktualnym Xcode oraz RoboVM wymaga testów. To nie jest jeszcze pełny zamiennik APK.

## Odtworzenie z repozytorium (nie dotyczy gotowego ZIP)

Ustaw `APKTOOL` na bezwzględną ścieżkę do Apktool 2.4.1 oraz `PYTHONPATH` na katalog Enjarify (testowano `6364dfb30f7862873b84ec5fad1d1286c526ba0b`). Z katalogu głównego wykonaj `python3 ios/prepare.py`. Dodatkowy test `sh ios/check.sh` wymaga środowiska jak dla `mod/tests/test.sh`: JPype1, Java, `ANDROID_JAR`, `ECJ` lub odpowiedni javac oraz Node z `node:sqlite`. `python3 ios/export.py` tworzy prywatny ZIP bez testowych klas, kont, kluczy lub danych graczy.
