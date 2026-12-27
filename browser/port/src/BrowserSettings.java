package com.ackmi.basics.common;

import com.badlogic.gdx.audio.Music;
import org.teavm.jso.JSBody;

public final class BrowserSettings {
    @JSBody(params="size", script="return size * (window.hlScale || 1);")
    public static native float scale(float size);
    @JSBody(script="return window.hlVolume == null ? 1 : window.hlVolume;")
    private static native float volume();
    private static Music last;
    private static float gain;

    public static void music() {
        Music track = Game.ASSETS == null ? null : Game.ASSETS.music_new;
        float value = volume();
        if (track != null && (track != last || value != gain)) track.setVolume(value);
        last = track;
        gain = value;
    }
}
