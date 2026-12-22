package com.ackmi.the_hinterlands;

import java.io.*;
import java.util.*;

/** File transaction shared by the Android launcher and JVM rollback tests. */
public class SaveFiles {
    static final String BASE = "games/ackmi/thehinterlands";
    final File files, prefs, home, credential, stage, previous, journal;

    public SaveFiles(File files, File home) {
        this.files = files;
        prefs = new File(files.getParentFile(), "shared_prefs");
        this.home = home;
        credential = new File(home, "login");
        stage = new File(home, "incoming");
        previous = new File(home, "previous");
        journal = new File(home, "restoring");
    }

    Map<String,File> paths(File root) throws Exception {
        Map<String,File> paths = new LinkedHashMap<String,File>();
        paths.put("saves", new File(root, BASE));
        paths.put("legacy", new File(root, "game/ackmi/thehinterlands"));
        paths.put("settings/prefs.json", new File(files, "assets/data/prefs.json"));
        if (prefs.exists()) {
            File[] listing = prefs.listFiles();
            Archive.check(listing != null);
            for (File file : listing) if (Archive.preference(file.getName())) paths.put("prefs/" + file.getName(), file);
        }
        return paths;
    }

    private static void remove(File file) throws IOException {
        if (!file.exists()) return;
        Archive.checkLink(file);
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            Archive.check(children != null);
            for (File child : children) remove(child);
        }
        Archive.check(file.delete());
    }

    private static void move(File from, File to) throws IOException {
        to.getParentFile().mkdirs();
        Archive.check(!to.exists() && from.renameTo(to));
    }

    private File destination(String path) throws Exception {
        if (path.equals("login")) return credential;
        if (path.startsWith("prefs/")) return new File(prefs, path.substring(6));
        return paths(files).get(path);
    }

    // A crash between renames leaves the journal in place. Replay is idempotent:
    // an old file is either still live or present in previous/, never discarded.
    public void recover() throws Exception {
        if (journal.exists()) {
            DataInputStream in = new DataInputStream(new FileInputStream(journal));
            try {
                for (int n = in.readInt(); n > 0; n--) {
                    String path = in.readUTF();
                    boolean existed = in.readBoolean();
                    File old = new File(previous, path), dest = destination(path);
                    if (!existed || old.exists()) remove(dest);
                    if (old.exists()) move(old, dest);
                }
            } finally { in.close(); }
            Archive.check(journal.delete());
        }
        remove(stage);
        remove(previous);
    }

    public void install() throws Exception {
        Map<String,File> targets = paths(files);
        File[] settings = new File(stage, "prefs").listFiles();
        if (settings != null) for (File file : settings)
            targets.put("prefs/" + file.getName(), new File(prefs, file.getName()));
        // Android restores a .bak in preference to the XML on the next open.
        for (String path : new ArrayList<String>(targets.keySet())) {
            if (path.startsWith("prefs/")) targets.put(path + ".bak", destination(path + ".bak"));
        }
        targets.put("login", credential);
        File plan = new File(home, "plan");
        FileOutputStream raw = new FileOutputStream(plan);
        DataOutputStream log = new DataOutputStream(raw);
        try {
            log.writeInt(targets.size());
            for (String path : targets.keySet()) {
                log.writeUTF(path);
                log.writeBoolean(targets.get(path).exists());
            }
            raw.getFD().sync();
        } finally { log.close(); }
        move(plan, journal);
        for (String path : targets.keySet()) {
            File dest = targets.get(path), next = new File(stage, path);
            if (dest.exists()) move(dest, new File(previous, path));
            if (next.exists()) move(next, dest);
        }
    }

    public void commit() throws IOException {
        Archive.check(journal.delete());
    }
}
