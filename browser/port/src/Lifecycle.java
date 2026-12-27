package com.ackmi.the_hinterlands.ui;

import com.ackmi.basics.common.Game;
import com.badlogic.gdx.ApplicationListener;
import com.ackmi.the_hinterlands.ingame.GameScreen;
import com.ackmi.the_hinterlands.ingame.Desktop;
import org.teavm.jso.JSBody;

/** Monitor the real APK lifecycle without substituting any screens or drawing calls. */
public final class Lifecycle implements ApplicationListener {
    private final Game game;
    private final port.LocalSaves saves = new port.LocalSaves();
    private boolean menuShown;
    @JSBody(script = "return location.search === '?check';")
    private static native boolean checking();
    @JSBody(params = {"x", "y"}, script = "window.playerPosition = {x, y};")
    private static native void observe(float x, float y);
    private final boolean check = checking();
    public Lifecycle(Game game) { this.game = game; }
    public void create() {
        saves.restore();
        game.create();
        System.out.println("HinterLands: created");
    }
    public void render() {
        port.Transport.poll();
        Desktop.update(game);
        game.render();
        com.ackmi.basics.common.BrowserSettings.music();
        Desktop.endFrame();
        if (menuShown) saves.update(game);
        if (check && game.screen instanceof GameScreen screen && screen.my_char != null) {
            observe(screen.my_char.x, screen.my_char.y);
            Desktop.observe(screen);
        }
        if (!menuShown && game.screen instanceof LoadingScreen && ((LoadingScreen) game.screen).menu != null) {
            menuShown = true;
            System.out.println("HinterLands: menu initialized");
        }
    }
    public void resize(int width, int height) { game.resize(width, height); }
    public void pause() { game.pause(); }
    public void resume() { game.resume(); }
    public void dispose() { game.dispose(); }
}
