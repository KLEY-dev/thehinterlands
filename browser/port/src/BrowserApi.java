package port;

import com.badlogic.gdx.Input;
import com.badlogic.gdx.Gdx;


/** Library API compatibility for the DEX-era Java and libGDX calls. */
public final class BrowserApi {
    public static void fitLabel(com.ackmi.basics.ui.TextFitToContainer label) {
        label.font.setScale(1f);
        var layout = new com.badlogic.gdx.graphics.g2d.GlyphLayout(label.font.GetFont(), label.GetText());
        float width = Math.max(1, label.parent.width - 1);
        float height = Math.max(1, label.parent.height);
        label.font_scale = Math.min(5f, Math.min(width / Math.max(1, layout.width),
                height / Math.max(1, layout.height)));
        label.centered_x = label.centered_y = true;
        label.FontSizeChanged();
    }

    public static float wrapWidth(com.ackmi.basics.ui.FontRef ref, CharSequence text, float width) {
        var font = ref.GetFont();
        if (text == null || text.length() < 2 || width >= 4 * font.getCapHeight()) return width;
        var layout = new com.badlogic.gdx.graphics.g2d.GlyphLayout(font, text);
        return Math.max(width, Math.min(layout.width + 1, Gdx.graphics.getWidth() * .9f));
    }

    public static void catchBack(Input input, boolean value) {
        input.setCatchKey(Input.Keys.BACK, value);
    }
    public static void copy(String s, int start, int end, byte[] dest, int offset) {
        for (int i = start; i < end; i++) dest[offset++] = (byte) s.charAt(i);
    }
    public static byte[] ascii(byte[] bytes, int high, int start, int length) {
        // Kryo uses the deprecated String constructor for ASCII input only.
        if (high != 0) throw new IllegalArgumentException("Non-ASCII high byte");
        return java.util.Arrays.copyOfRange(bytes, start, start + length);
    }
    public static Class<?> load(ClassLoader loader, String name) throws ClassNotFoundException {
        if (name.contains("Unsafe")) throw new ClassNotFoundException(name);
        return Class.forName(name);
    }
    // APK saves use both java.io streams and FileHandle.list(). Both must see
    // the same paths, rather than the backend's separate asset database.
    public static com.badlogic.gdx.files.FileHandle local(com.badlogic.gdx.Files files, String path) {
        return new com.badlogic.gdx.files.FileHandle(new java.io.File("/", path));
    }
    public static String readFile(String path) {
        var file = Gdx.files.internal(path);
        return file.exists() ? file.readString("UTF-8") : "";
    }
    public static Object table(Object kryo, Object input, Class<?> type) {
        String name = type.getComponentType().getName();
        String key;
        if (name.endsWith("Tiles$Tile_2015_30_04")) key = "tiles";
        else if (name.endsWith("Items$Item_2015_30_04")) key = "items";
        else throw new IllegalArgumentException(name);
        var json = new com.badlogic.gdx.utils.Json();
        json.setTypeName(null);
        Object records = json.fromJson(type, Gdx.files.internal(key + ".json").readString("UTF-8"));
        System.out.println("HinterLands: " + key + " " + java.lang.reflect.Array.getLength(records));
        return records;
    }
}
