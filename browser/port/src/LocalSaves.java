package port;

import com.ackmi.basics.common.Game;
import com.ackmi.the_hinterlands.ingame.GameScreen;
import com.badlogic.gdx.files.FileHandle;
import com.badlogic.gdx.utils.Base64Coder;
import java.io.File;
import org.teavm.jso.JSBody;

/** Mirror the game's files, not a separate model of its inventory or world. */
public final class LocalSaves {
    private static final File ROOT = new File("/games/ackmi/thehinterlands");
    private long nextScan, nextSave;
    private boolean inWorld;

    @JSBody(script = "return window.hlSaves.paths.length;")
    private static native int count();
    @JSBody(params = "i", script = "return window.hlSaves.paths[i];")
    private static native String path(int i);
    @JSBody(params = "name", script = "return window.hlSaves.files[name];")
    private static native String content(String name);
    @JSBody(script = "return window.hlSaves.requested;")
    private static native boolean requested();
    @JSBody(script = "return window.hlSaves.begin();")
    private static native boolean begin();
    @JSBody(params = {"name", "data"}, script = "window.hlSaves.pending[name] = data;")
    private static native void add(String name, String data);
    @JSBody(params = "manual", script = "window.hlSaves.commit(manual);")
    private static native void commit(boolean manual);
    @JSBody(script = "window.hlSaves.fail();")
    private static native void fail();

    public void restore() {
        for (int i = 0; i < count(); i++) {
            String name = path(i);
            FileHandle handle = new FileHandle(new File(ROOT, name));
            handle.parent().mkdirs();
            handle.writeBytes(Base64Coder.decode(content(name)), false);
        }
        System.out.println("HinterLands: restored files " + count());
    }

    private void collect(File folder, String prefix) {
        if (!folder.exists()) return;
        File[] entries = folder.listFiles();
        if (entries == null) throw new IllegalStateException("Cannot read saves");
        for (File entry : entries) {
            String name = prefix + entry.getName();
            if (name.equals("mm_world")) continue; // disposable animated title backdrop
            if (entry.isDirectory()) collect(entry, name + "/");
            else add(name, new String(Base64Coder.encode(new FileHandle(entry).readBytes())));
        }
    }

    public void update(Game game) {
        long now = System.currentTimeMillis();
        boolean manual = requested();
        boolean playing = game.screen instanceof GameScreen;
        if (playing != inWorld) {
            nextSave = now + 30000;
            nextScan = 0;
            inWorld = playing;
        }
        if (!manual && now < nextScan) return;
        GameScreen screen = playing ? (GameScreen) game.screen : null;
        boolean active = playing && screen.state == 2 && screen.my_char != null &&
            screen.server_game != null && screen.server_game.game_instance != null &&
            screen.server_game.game_instance.world != null;
        if (manual && playing && !active) return;
        if (!begin()) return;
        nextScan = now + (playing ? 5000 : 1000);
        try {
            if (active && (manual || now >= nextSave)) {
                nextSave = now + 30000;
                game.gh.SAVED_GAME_DATA.SaveExistingCharacter(screen.my_char, game.gh.eam);
                game.gh.SAVED_GAME_DATA.SaveExistingWorld(screen.server_game.game_instance.world);
                screen.server_game.SaveServerStuff();
            }
            collect(ROOT, "");
            commit(manual);
        } catch (Exception e) {
            System.err.println("HinterLands: save failed: " + e);
            fail();
        }
    }
}
