package com.ackmi.the_hinterlands.ui.inventory;

/** Use the actual HUD lists: APK SelectBtn moves the selected item to index zero. */
public final class Slots {
    public static void press(QuickSelectButtons hud, int key) {
        QuickSelectButton slot = switch (Math.abs(key)) {
            case 1 -> hud.btn_tools;
            case 2 -> hud.btn_tiles_items;
            case 3 -> hud.btn_consumables;
            default -> throw new IllegalArgumentException();
        };
        if (hud.disabled || !hud.visible || slot.disabled || !slot.visible) return;
        hud.CloseAll();
        if (key < 0) slot.ClickedOn();
        else slot.SelectBtn(0);
    }
    public static int opened(QuickSelectButtons hud) {
        return hud.btn_tools.open ? 1 : hud.btn_tiles_items.open ? 2 : hud.btn_consumables.open ? 3 : 0;
    }
}
