package port;

import com.ackmi.basics.common.Game;
import com.github.xpenatan.gdx.teavm.backends.web.WebApplication;
import com.github.xpenatan.gdx.teavm.backends.web.WebApplicationConfiguration;

public final class WebLauncher extends Platform {
    public static void main(String[] args) {
        Game game = Platform.start(() -> { throw new UnsupportedOperationException("Browser login unavailable"); }, new WebLauncher());
        Game.MODEL = "Browser";
        WebApplicationConfiguration config = new WebApplicationConfiguration();
        config.width = 0;
        config.height = 0;
        config.preloadListener = loader -> loader.loadScript("freetype.js");
        new WebApplication(game, config);
    }
}
