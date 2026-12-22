package com.ackmi.the_hinterlands.ui;

import com.ackmi.basics.common.Game;
import com.badlogic.gdx.ApplicationListener;

/** Monitor the real APK lifecycle without substituting any screens or drawing calls. */
public final class Lifecycle implements ApplicationListener {
    private final Game game;
    private boolean menuShown;
    public Lifecycle(Game game) { this.game = game; }
    public void create() {
        game.create();
        System.out.println("HinterLands: created");
    }
    public void render() {
        game.render();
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
