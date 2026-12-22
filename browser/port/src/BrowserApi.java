package port;

import com.badlogic.gdx.Input;
import com.badlogic.gdx.Gdx;
import org.bouncycastle.crypto.digests.MD5Digest;

/** Library API compatibility for the DEX-era Java and libGDX calls. */
public final class BrowserApi {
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
    // Match UUID.nameUUIDFromBytes for the original Teams world identifier.
    public static String worldId(byte[] bytes) {
        MD5Digest digest = new MD5Digest();
        digest.update(bytes, 0, bytes.length);
        byte[] id = new byte[16];
        digest.doFinal(id, 0);
        id[6] = (byte)((id[6] & 15) | 48);
        id[8] = (byte)((id[8] & 63) | 128);
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < id.length; i++) {
            if (i == 4 || i == 6 || i == 8 || i == 10) result.append('-');
            result.append(Character.forDigit((id[i] >>> 4) & 15, 16));
            result.append(Character.forDigit(id[i] & 15, 16));
        }
        return result.toString();
    }
}
