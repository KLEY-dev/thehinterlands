package com.ackmi.the_hinterlands.ingame;

import com.ackmi.basics.common.Game;
import com.ackmi.the_hinterlands.entities.PlayerNew;
import com.ackmi.the_hinterlands.ui.inventory.Slots;
import com.badlogic.gdx.Input;
import org.teavm.jso.JSBody;

public final class Desktop {
    @JSBody(script = "return window.hlInput.keys.shift() || 0;")
    private static native int key();
    @JSBody(script = "const i=window.hlInput, w=i.wheel; i.wheel=0; return w;")
    private static native int wheel();
    @JSBody(script = "return window.hlInput.shield;")
    private static native boolean shield();
    @JSBody(script = "window.hlInput.endFrame();")
    public static native void endFrame();
    @JSBody(params={"touch"}, script = "return touch && !window.hlInput.mouse;")
    private static native boolean touchOnly(boolean touch);
    public static Boolean touchControls(Boolean enabled) { return touchOnly(enabled); }
    private static boolean blocking;
    public static Boolean blockDown(Boolean down) { return blocking || down; }

    // World clicks use a separate middle-button guard before any attack or tool use.
    public static boolean worldButtonPressed(Input input, int button) {
        return (blocking && button == Input.Buttons.MIDDLE) || input.isButtonPressed(button);
    }

    @JSBody(params={"active"}, script = "window.hlInput.menuKeys=active;")
    private static native void menuKeys(boolean active);

    public static void update(Game game) {
        blocking = false;
        int scroll = wheel();
        if (!(game.screen instanceof GameScreen s) || s.state != 2 || s.my_char == null || s.game_ui == null ||
                s.keyboard == null || s.keyboard.text_input_active != null) {
            Slots.reset();
            menuKeys(false);
            while (key() != 0) {} // Discard menu and typing events.
            return;
        }
        GameUI ui = s.game_ui;
        menuKeys(true); // Reserve Tab through the frame when another panel closes.
        for (int k; (k = key()) != 0;) {
            boolean play = s.my_char.UI_open_type == PlayerNew.UI_OPEN_NONE;
            if (k == 4 && (play || ui.inventory_elder.visible))
                ui.inventory_elder.SetVisible(!ui.inventory_elder.visible);
            else if (k == 5 && (play || ui.crafting_window_elder.visible))
                ui.crafting_window_elder.SetVisible(!ui.crafting_window_elder.visible);
            else if (k == 6 && (play || ui.window_social.visible))
                ui.window_social.SetVisible(!ui.window_social.visible);
            else if (play && Math.abs(k) <= 3) Slots.press(ui.quick_select_btns, k);
        }
        if (s.my_char.UI_open_type != PlayerNew.UI_OPEN_NONE) {
            Slots.reset();
            return;
        }
        Slots.touch(ui.quick_select_btns);
        blocking = shield();
        for (int n = 0; n < Math.abs(scroll); n++) {
            if (scroll > 0) s.camera_follow.ZoomOutFast();
            else s.camera_follow.ZoomInFast();
        }
    }

    @JSBody(params={"zoom","inventory","crafting","map","slot","item","shield","light","heavy","damage"}, script =
        "window.hudState={zoom,inventory,crafting,map,slot,item,shield,light,heavy,damage};")
    private static native void report(float zoom, boolean inventory, boolean crafting, boolean map, int slot, int item, boolean shield, boolean light, int heavy, float damage);
    public static void observe(GameScreen s) {
        if (s.state != 2 || s.game_ui == null) return;
        PlayerNew p = s.my_char;
        report(s.camera_follow.zoom, s.game_ui.inventory_elder.visible,
            s.game_ui.crafting_window_elder.visible, s.game_ui.window_social.visible, Slots.opened(s.game_ui.quick_select_btns),
            p.GetItemHeld().id, p.shield_active, p.attack_light_anim_playing, p.attacking_heavy,
            PlayerNew.weaponDamage(p.GetItemHeld()));
    }
}
