package com.ackmi.the_hinterlands;

import org.teavm.jso.JSBody;

/** Browser equivalent of the APK's background server-list request. */
public final class CloudStatus {
    public int online, capacity = 12, ping;
    public boolean locked, done;
    private static CloudStatus pending;
    @JSBody(script = "window.hlCloud.refresh();")
    private static native void request();
    @JSBody(params = "field", script = "return window.hlCloud.status[field] | 0;")
    private static native int get(String field);
    public void start() {
        pending = this;
        request();
    }
    public static void poll() {
        if (pending == null || get("ping") == 0) return;
        pending.online = get("online");
        pending.capacity = get("capacity");
        pending.locked = get("passwordRequired") != 0;
        pending.ping = get("ping");
        pending.done = true;
        pending = null;
    }
}
