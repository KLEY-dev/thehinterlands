package port;

import com.badlogic.gdx.Input;
import java.util.UUID;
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
    // Match UUID.nameUUIDFromBytes for the original Teams world identifier.
    public static UUID worldId(byte[] bytes) {
        MD5Digest digest = new MD5Digest();
        digest.update(bytes, 0, bytes.length);
        byte[] id = new byte[16];
        digest.doFinal(id, 0);
        id[6] = (byte)((id[6] & 15) | 48);
        id[8] = (byte)((id[8] & 63) | 128);
        long a = 0, b = 0;
        for (int i = 0; i < 8; i++) {
            a = a << 8 | (id[i] & 255);
            b = b << 8 | (id[i+8] & 255);
        }
        return new UUID(a,b);
    }
}
