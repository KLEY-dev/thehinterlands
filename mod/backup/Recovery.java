package com.ackmi.the_hinterlands;

import java.io.*;
import java.security.*;
import java.security.spec.*;
import java.util.Arrays;

/** One-hop delegation. The original AndroidKeyStore private key never leaves Android. */
public final class Recovery {
    private static final int SPKI = 91;
    private static final byte[] LABEL = "Hinterlands:account-recovery:v1:".getBytes(java.nio.charset.StandardCharsets.UTF_8);
    final KeyPair pair;
    final byte[] chain;

    private Recovery(KeyPair pair, byte[] chain) {
        this.pair = pair;
        this.chain = chain;
    }

    public static Recovery issue(KeyPair device) throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair backup = gen.generateKeyPair();
        byte[] delegate = backup.getPublic().getEncoded();
        Signature signature = Signature.getInstance("SHA256withECDSA");
        signature.initSign(device.getPrivate());
        signature.update(LABEL);
        signature.update(delegate);
        ByteArrayOutputStream chain = new ByteArrayOutputStream();
        chain.write(device.getPublic().getEncoded());
        chain.write(delegate);
        chain.write(signature.sign());
        return new Recovery(backup, chain.toByteArray());
    }

    public static byte[] root(byte[] chain) {
        return Arrays.copyOf(chain, SPKI);
    }

    private static PublicKey decode(byte[] spki) throws Exception {
        PublicKey key = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spki));
        if (!Arrays.equals(key.getEncoded(), spki)) throw new InvalidKeyException();
        return key;
    }

    // Ordinary logins still use the original 91-byte public key on the wire.
    public static PublicKey signer(byte[] chain) throws Exception {
        if (chain.length == SPKI) return decode(chain);
        if (chain.length < 190 || chain.length > 254) throw new InvalidKeyException();
        Signature signature = Signature.getInstance("SHA256withECDSA");
        signature.initVerify(decode(root(chain)));
        signature.update(LABEL);
        signature.update(chain, SPKI, SPKI);
        if (!signature.verify(chain, 182, chain.length - 182)) throw new InvalidKeyException();
        return decode(Arrays.copyOfRange(chain, SPKI, 182));
    }

    public byte[] encode() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(chain.length);
        out.write(chain);
        out.write(pair.getPrivate().getEncoded());
        return out.toByteArray();
    }

    public static Recovery read(byte[] data) throws Exception {
        int n = data[0] & 255;
        if (n < 190 || n >= data.length || data.length > 1024) throw new InvalidKeyException();
        byte[] chain = Arrays.copyOfRange(data, 1, n + 1);
        PublicKey key = signer(chain);
        PrivateKey secret = KeyFactory.getInstance("EC").generatePrivate(
            new PKCS8EncodedKeySpec(Arrays.copyOfRange(data, n + 1, data.length)));
        Signature test = Signature.getInstance("SHA256withECDSA");
        test.initSign(secret);
        test.update(LABEL);
        byte[] proof = test.sign();
        test.initVerify(key);
        test.update(LABEL);
        if (!test.verify(proof)) throw new InvalidKeyException();
        return new Recovery(new KeyPair(key, secret), chain);
    }

    // Installed only when the game loads a restored login from private storage.
    static volatile Recovery active;
    public static byte[] envelope(byte[] key) {
        Recovery account = active;
        return account != null && Arrays.equals(key, account.pair.getPublic().getEncoded())
            ? account.chain.clone() : key;
    }
}
