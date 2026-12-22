package com.ackmi.the_hinterlands;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/** Time the world response on a warm connection, not DNS and TLS startup. */
public final class CloudStatus extends Thread {
    public int online, capacity = 12, ping;
    public boolean locked;
    public volatile boolean done;

    public void run() {
        try {
            probe();
            // Fully consuming the first response allows HTTP connection reuse.
            // Keep the first real measurement if the warm request fails.
            if (ping != 0) probe();
        } catch (Exception unavailable) {
            // The bookmark remains usable without status data.
        } finally { done = true; }
    }

    private void probe() throws Exception {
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
            long elapsed = System.nanoTime() - start;
            c = null; // The stream was drained and closed; leave the socket pooled.
            JSONObject data = new JSONObject(new String(buf, 0, size, "UTF-8"));
            if (!"cloud-4".equals(data.getString("protocol"))) return;
            int count = data.getInt("online"), max = data.getInt("capacity");
            if (count < 0 || count > max || max < 1) return;
            locked = data.getBoolean("passwordRequired");
            online = count;
            capacity = max;
            ping = Math.max(1, (int)(elapsed / 1000000L));
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
