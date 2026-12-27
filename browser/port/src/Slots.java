package com.ackmi.the_hinterlands.ui.inventory;

import com.ackmi.basics.common.Game;
import org.teavm.jso.JSBody;

/** Use the actual HUD lists: APK SelectBtn moves the selected item to index zero. */
public final class Slots {
    private static QuickSelectButton slot(QuickSelectButtons hud, int key) {
        return switch (Math.abs(key)) {
            case 1 -> hud.btn_tools;
            case 2 -> hud.btn_tiles_items;
            case 3 -> hud.btn_consumables;
            default -> throw new IllegalArgumentException();
        };
    }
    public static void press(QuickSelectButtons hud, int key) {
        QuickSelectButton slot = slot(hud, key);
        if (hud.disabled || !hud.visible || slot.disabled || !slot.visible) return;
        hud.CloseAll();
        if (key < 0) slot.ClickedOn();
        else slot.SelectBtn(0);
    }
    @JSBody(script = "window.hlSlots.reset();")
    public static native void reset();
    @JSBody(params={"key","x","y","width","height","row","open","scroll"}, script =
        "window.hlSlots.bounds[key]={x,y,width,height,row,open,scroll};")
    private static native void bounds(int key, float x, float y, float width, float height, float row, boolean open, boolean scroll);
    @JSBody(script = "return window.hlSlots.queue.shift() || 0;")
    private static native int command();

    public static void touch(QuickSelectButtons hud) {
        if (hud == null || hud.disabled || !hud.visible) { reset(); return; }
        for (int cmd; (cmd = command()) != 0;) {
            QuickSelectButton b = slot(hud, cmd % 10);
            if (b.disabled || !b.visible) continue;
            if (cmd < 10) press(hud, -cmd);
            else if (b.open && b.btns != null) {
                int row = cmd / 10 - 1;
                if (row < b.btns.size() && row * b.height_closed < b.height) {
                    b.SelectBtn(row);
                    b.ClickedOn();
                }
            }
        }
        for (int i = 1; i <= 3; i++) {
            QuickSelectButton b = slot(hud, i);
            bounds(i, b.x / Game.SCREEN_WIDTH, b.y / Game.SCREEN_HEIGHT,
                b.disabled || !b.visible ? 0 : b.width / Game.SCREEN_WIDTH,
                b.height / Game.SCREEN_HEIGHT, b.height_closed / Game.SCREEN_HEIGHT,
                b.open, b.open && b.btns != null && b.btns.size() * b.height_closed > b.height);
        }
    }
    public static int opened(QuickSelectButtons hud) {
        return hud.btn_tools.open ? 1 : hud.btn_tiles_items.open ? 2 : hud.btn_consumables.open ? 3 : 0;
    }
}
