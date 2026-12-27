import com.ackmi.the_hinterlands.Archive;
import com.ackmi.the_hinterlands.Recovery;
import java.io.*;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.nio.file.*;
import java.util.*;

/** Cross-read production Chrome and Android archives in a throwaway directory. */
class BackupCheck {
    public static void main(String[] args) throws Exception {
        char[] password = "disposable test pass".toCharArray();
        File stage = new File("stage");
        try (InputStream in = new FileInputStream("browser.hlb")) {
            Archive.read(in, password, stage);
        }
        File tree = new File(stage, "saves");
        if (!Files.readString(new File(tree, "worlds/Łódź🌲/test").toPath()).equals("a".repeat(65537)))
            throw new AssertionError("Missing multi-block save");
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair device = gen.generateKeyPair();
        byte[] account = Recovery.issue(device).encode();
        try (OutputStream out = new FileOutputStream("android.hlb")) {
            Archive.write(out, password, account, Map.of("saves", tree));
        }
        byte[] id = MessageDigest.getInstance("SHA-256").digest(device.getPublic().getEncoded());
        System.out.print(Base64.getEncoder().encodeToString(id));
    }
}
