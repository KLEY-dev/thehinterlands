package com.ackmi.the_hinterlands;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/** One public, unauthenticated health check per server-list refresh. */
public final class CloudStatus extends Thread {
    public int online, capacity = 8, ping;
    public boolean locked;
    public volatile boolean done;

    public void run() {
        HttpURLConnection c = null;
        try {
            long start = System.nanoTime();
            c = (HttpURLConnection) new URL("https://thehinterlands.enclave-empire.workers.dev/health").openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(4000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return;
            InputStream in = c.getInputStream();
            byte[] buf = new byte[4096];
            int size = 0;
            try {
                while (size < buf.length) {
                    int n = in.read(buf, size, buf.length - size);
                    if (n < 0) break;
                    size += n;
                }
            } finally { in.close(); }
            JSONObject data = new JSONObject(new String(buf, 0, size, "UTF-8"));
            if (!"cloud-4".equals(data.getString("protocol"))) return;
            int count = data.getInt("online"), max = data.getInt("capacity");
            if (count < 0 || count > max || max < 1) return;
            locked = data.getBoolean("passwordRequired");
            online = count;
            capacity = max;
            ping = Math.max(1, (int)((System.nanoTime() - start) / 1000000L));
        } catch (Exception unavailable) {
            // Keep the static bookmark usable even if the status check fails.
        } finally {
            done = true;
            if (c != null) c.disconnect();
        }
    }
}
