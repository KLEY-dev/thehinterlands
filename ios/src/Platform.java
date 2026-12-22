package port;

import com.ackmi.basics.common.Game;
import com.ackmi.basics.common.InterfaceBlank;
import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.utils.Base64Coder;
import java.security.KeyPair;
import java.util.Locale;

/** Adapter for the portable interface already present in version 0.449. */
public class Platform extends InterfaceBlank {
    public interface Identity { KeyPair load() throws Exception; }
    private static Identity identity;

    public static Game start(Identity storage, Platform platform) {
        identity = storage;
        Game.APP_STORE = 4; // Game.<clinit> sets IOS to 4; ECJ inlines its pre-init 0.
        Game.VERSION = "0.449";
        Game.MODEL = "iOS";
        Game.BLUETOOTH_ENABLED = false;
        return new Game(platform, Boolean.FALSE);
    }

    public static KeyPair login() throws Exception { return identity.load(); }

    // The three original Android Base64 calls use standard padding, no wrapping.
    public static String encodeToString(byte[] data, int flags) {
        return new String(Base64Coder.encode(data));
    }
    public static byte[] decode(String data, int flags) { return Base64Coder.decode(data); }
    public static int e(String tag, String message) {
        Gdx.app.error(tag, message);
        return 0;
    }
    public static int e(String tag, String message, Throwable cause) {
        Gdx.app.error(tag, message, cause);
        return 0;
    }

    @Override public int GetLanguage() {
        String[] languages = {"en", "ru", "th", "pl", "de", "pt", "es", "cs", "fr"};
        String language = Locale.getDefault().getLanguage();
        for (int i = 0; i < languages.length; i++) if (languages[i].equals(language)) return i;
        return 0;
    }
    @Override public double GetAvailableSDSpace() {
        return Gdx.files.local("").file().getUsableSpace();
    }
    @Override public void OpenLink(String url) {
        if (url.startsWith("https://")) Gdx.net.openURI(url);
    }
    @Override public void SendCrashReport(Exception ex, String message) {
        Gdx.app.error("HinterLands", message, ex);
    }
    @Override public void SendCrashReport(Exception ex, String message, boolean fatal) {
        SendCrashReport(ex, message);
    }
}
