package port;

import com.ackmi.the_hinterlands.networking2.Cloud;
import org.teavm.jso.JSBody;

/** Drain only the current browser socket on the libGDX thread. */
public final class Transport {
    private static Cloud current;
    @JSBody(params = {"password", "legacy"}, script = "window.hlCloud.open(password, legacy);")
    private static native void connect(String password, boolean legacy);
    @JSBody(script = "window.hlCloud.stop();")
    private static native void close();
    @JSBody(script = "return window.hlCloud.identity;")
    public static native String identity();
    @JSBody(script = "return window.hlCloud.next();")
    private static native String next();
    @JSBody(params = "text", script = "window.hlCloud.send(text);")
    private static native void write(String text);
    public static void open(Cloud client, String password, String host) {
        current = client;
        connect(password, "cloud-old".equalsIgnoreCase(host));
    }
    public static void stop(Cloud client) {
        if (current != client) return;
        current = null;
        close();
    }
    public static void send(Cloud client, String text) {
        if (client == current) write(text);
    }
    public static void poll() {
        com.ackmi.the_hinterlands.CloudStatus.poll();
        for (int i = 0; current != null && i < 128; i++) {
            String message = next();
            if (message == null) return;
            if (message.isEmpty()) {
                current.failed();
                return;
            }
            current.onMessage(message);
        }
    }
}
