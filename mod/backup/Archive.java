package com.ackmi.the_hinterlands;

import java.io.*;
import java.nio.ByteBuffer;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.*;

/** A bounded, authenticated stream. Never extract into live game directories. */
public final class Archive {
    private static final int MAGIC = 0x484c4201; // HLB, version 1
    private static final int BLOCK = 65536;
    private static final long LIMIT = 1024L * 1024 * 1024;
    private static final int FILES = 50000;
    private static final String TEAMS = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\\.xml";
    private final SecretKey key;
    private long index, bytes;
    private int count;
    private final byte[] buffer = new byte[BLOCK];

    private Archive(char[] password, byte[] salt) throws Exception {
        // PBKDF2-HMAC-SHA1 also works on Android 6 and 7. One 128-bit block.
        PBEKeySpec spec = new PBEKeySpec(password, salt, 1300000, 128);
        try {
            SecretKeyFactory kdf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1");
            key = new SecretKeySpec(kdf.generateSecret(spec).getEncoded(), "AES");
        } finally { spec.clearPassword(); }
    }

    private Cipher cipher(int mode) throws Exception {
        // Each archive has a fresh salt/key. Position binds order, including the end marker.
        byte[] iv = ByteBuffer.allocate(12).putInt(MAGIC).putLong(index++).array();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(128, iv));
        return cipher;
    }

    private void put(DataOutputStream out, byte[] data, int n) throws Exception {
        byte[] sealed = cipher(Cipher.ENCRYPT_MODE).doFinal(data, 0, n);
        out.writeInt(sealed.length);
        out.write(sealed);
    }

    private byte[] get(DataInputStream in, int max) throws Exception {
        int n = in.readInt();
        check(n >= 16 && n <= max + 16);
        byte[] sealed = new byte[n];
        in.readFully(sealed);
        return cipher(Cipher.DECRYPT_MODE).doFinal(sealed);
    }

    static void check(boolean ok) throws IOException {
        if (!ok) throw new IOException("Invalid or incomplete save");
    }

    static void checkLink(File file) throws IOException {
        // Android may alias the app data directory itself (e.g. /data/user/0).
        File direct = new File(file.getParentFile().getCanonicalFile(), file.getName());
        check(direct.equals(file.getCanonicalFile()));
    }

    static boolean preference(String name) {
        return name.equals(".ackmi_the_hinterlands.xml") || name.matches(TEAMS);
    }

    private void entry(String path, long size) throws Exception {
        check(path.length() <= 2048 && path.indexOf('\\') < 0 && path.indexOf(0) < 0);
        String[] parts = path.split("/", -1);
        check(parts.length >= 2 && parts.length <= 32);
        for (String part : parts) check(part.length() > 0 && !part.equals(".") && !part.equals(".."));
        check(parts[0].equals("saves") || parts[0].equals("legacy") ||
              path.equals("settings/prefs.json") || (parts.length == 2 && parts[0].equals("prefs") && preference(parts[1])));
        check(++count <= FILES && size >= 0 && size <= LIMIT - bytes);
        bytes += size;
    }

    private void add(DataOutputStream out, String path, File source) throws Exception {
        checkLink(source);
        if (source.isDirectory()) {
            File[] children = source.listFiles();
            check(children != null && path.split("/").length < 32);
            for (File child : children) add(out, path + "/" + child.getName(), child);
            return;
        }
        check(source.isFile());
        long size = source.length();
        entry(path, size);
        ByteArrayOutputStream header = new ByteArrayOutputStream();
        DataOutputStream fields = new DataOutputStream(header);
        fields.writeUTF(path);
        fields.writeLong(size);
        put(out, header.toByteArray(), header.size());
        DataInputStream file = new DataInputStream(new BufferedInputStream(new FileInputStream(source)));
        try {
            while (size > 0) {
                int n = (int)Math.min(size, BLOCK);
                file.readFully(buffer, 0, n);
                put(out, buffer, n);
                size -= n;
            }
            check(file.read() == -1);
        } finally { file.close(); }
    }

    public static int write(OutputStream stream, char[] password, byte[] account, Map<String, File> roots) throws Exception {
        Recovery.read(account);
        byte[] salt = new byte[32];
        new SecureRandom().nextBytes(salt);
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(stream));
        out.writeInt(MAGIC);
        out.write(salt);
        Archive a = new Archive(password, salt);
        a.put(out, account, account.length);
        for (Map.Entry<String, File> root : roots.entrySet()) a.add(out, root.getKey(), root.getValue());
        a.put(out, a.buffer, 0);
        out.flush();
        return a.count;
    }

    public static byte[] read(InputStream stream, char[] password, File stage) throws Exception {
        DataInputStream in = new DataInputStream(new BufferedInputStream(stream));
        check(in.readInt() == MAGIC);
        byte[] salt = new byte[32];
        in.readFully(salt);
        Archive a = new Archive(password, salt);
        byte[] account = a.get(in, 1024);
        Recovery.read(account);
        for (;;) {
            byte[] header = a.get(in, 8192);
            if (header.length == 0) break;
            DataInputStream fields = new DataInputStream(new ByteArrayInputStream(header));
            String path = fields.readUTF();
            long size = fields.readLong();
            a.entry(path, size);
            File target = new File(stage, path);
            if (stage != null) check(target.getCanonicalPath().startsWith(stage.getCanonicalPath() + "/"));
            if (stage != null) target.getParentFile().mkdirs();
            if (stage != null) check(target.createNewFile());
            OutputStream file = stage == null ? null : new FileOutputStream(target);
            try {
                while (size > 0) {
                    int n = (int)Math.min(size, BLOCK);
                    byte[] data = a.get(in, n);
                    check(data.length == n);
                    if (file != null) file.write(data);
                    size -= n;
                }
            } finally { if (file != null) file.close(); }
        }
        check(in.read() == -1);
        return account;
    }
}
