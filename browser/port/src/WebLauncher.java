package port;

import com.ackmi.basics.common.Game;
import com.ackmi.the_hinterlands.ui.Lifecycle;
import com.github.xpenatan.gdx.teavm.backends.web.WebApplication;
import com.github.xpenatan.gdx.teavm.backends.web.WebApplicationConfiguration;

public final class WebLauncher extends Platform {
    @Override public double GetAvailableSDSpace() { return space(); }
    @org.teavm.jso.JSBody(script = "return window.hinterlandsSpace || 0;")
    private static native double space();
    @org.teavm.jso.JSBody(script = "if(navigator.storage) navigator.storage.estimate().then(s => window.hinterlandsSpace = s.quota - s.usage);")
    private static native void estimate();
    @org.teavm.jso.JSBody(script = "return location.search === '?parity';")
    private static native boolean checkPhysics();
    public static void main(String[] args) {
        if (checkPhysics()) { Parity.main(args); return; }
        estimate();
        Game game = Platform.start(() -> { throw new UnsupportedOperationException("Browser login unavailable"); }, new WebLauncher());
        Game.UpdateGameVersion("0.449");
        Game.MODEL = "Browser";
        WebApplicationConfiguration config = new WebApplicationConfiguration();
        config.width = 0;
        config.height = 0;
        config.preloadListener = loader -> loader.loadScript("freetype.js");
        config.storagePrefix = "hinterlands-0449";
        config.localStoragePrefix = "hinterlands-0449/assets";
        new WebApplication(new Lifecycle(game), config) {
            @Override protected void onError(Throwable error) {
                System.err.println("HinterLands: " + error);
                super.onError(error);
            }
        };
    }
}
