package com.ackmi.the_hinterlands;

import android.content.Context;
import android.os.Environment;
import android.security.keystore.*;
import com.ackmi.the_hinterlands.networking2.DeviceKey;
import java.io.*;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

/** Only encrypted recovery credentials persist in private storage. */
public final class Vault extends SaveFiles {
    private static final String WRAP = "hinterlands-recovery-v1";
    private final boolean isolated;
    Vault(Context app) {
        super(app.getFilesDir(), app.getNoBackupFilesDir());
        isolated = "com.ackmi.hinterlands_cloud".equals(app.getPackageName());
    }

    private static Key wrappingKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(WRAP)) return store.getKey(WRAP, null);
        if (!create) throw new InvalidKeyException();
        KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(WRAP, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return gen.generateKey();
    }

    private Recovery current() throws Exception {
        if (!credential.exists()) return null;
        Archive.check(credential.length() > 28 && credential.length() < 2048);
        byte[] sealed = new byte[(int)credential.length()];
        DataInputStream in = new DataInputStream(new FileInputStream(credential));
        try { in.readFully(sealed); } finally { in.close(); }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, wrappingKey(false), new GCMParameterSpec(128, sealed, 0, 12));
        return Recovery.read(cipher.doFinal(sealed, 12, sealed.length - 12));
    }

    public static KeyPair login(Context app) throws Exception {
        Vault vault = new Vault(app);
        Archive.check(!vault.journal.exists());
        Recovery account = vault.current();
        Recovery.active = account;
        return account == null ? DeviceKey.get() : account.pair;
    }

    public static boolean internal(Context app) {
        return "com.ackmi.hinterlands_cloud".equals(app.getPackageName()) ||
            (android.os.Build.VERSION.SDK_INT >= 23 && new Vault(app).credential.exists());
    }

    // Mirror the original SD_PRESENT write check. Never put restored data on
    // shared storage, even if the legacy storage permission is still granted.
    private File saveDir() {
        if (isolated || credential.exists()) return files;
        File storage = Environment.getExternalStorageDirectory();
        File dir = new File(storage, BASE + "/mm_world");
        try {
            if (dir.isDirectory()) {
                File probe = File.createTempFile("hlb", ".tmp", dir);
                probe.delete();
                return storage;
            }
        } catch (Exception unavailable) { /* Scoped storage: original uses local files. */ }
        return files;
    }

    int exportTo(OutputStream out, char[] password) throws Exception {
        Recovery account = current();
        if (account == null) account = Recovery.issue(DeviceKey.get());
        Map<String,File> roots = paths(saveDir());
        for (Iterator<File> i = roots.values().iterator(); i.hasNext();) if (!i.next().exists()) i.remove();
        return Archive.write(out, password, account.encode(), roots);
    }

    private void seal(byte[] account) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, wrappingKey(true));
        Archive.check(cipher.getIV().length == 12);
        FileOutputStream out = new FileOutputStream(new File(stage, "login"));
        try {
            out.write(cipher.getIV());
            out.write(cipher.doFinal(account));
            out.getFD().sync();
        } finally { out.close(); }
    }

    void restore(InputStream in, char[] password) throws Exception {
        recover();
        Archive.check(stage.mkdir());
        try {
            seal(Archive.read(in, password, stage));
            install();
            Archive.check(current() != null); // Confirm the new device can open the login before committing.
            commit();
        } finally { recover(); }
    }
}
