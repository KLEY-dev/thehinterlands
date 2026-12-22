package port;

import java.security.*;
import java.security.spec.*;
import java.util.Arrays;
import org.robovm.apple.corefoundation.CFData;
import org.robovm.apple.corefoundation.OSStatusException;
import org.robovm.apple.foundation.NSData;
import org.robovm.apple.security.*;

/** New installation identity. Never silently replace an inaccessible account. */
final class KeychainIdentity implements Platform.Identity {
    private static SecQuery query() {
        return new SecQuery().setClassType(SecClass.GenericPassword)
            .setAttributes(new SecAttributes().setService("HinterLands Cloud").setAccount("player-v2"));
    }

    @Override public synchronized KeyPair load() throws Exception {
        byte[] record;
        try {
            record = SecItem.getMatching(query().setReturn(new SecReturn().setShouldReturnData(true)))
                .as(CFData.class).getBytes();
        } catch (OSStatusException e) {
            if (e.getStatus().getStatusCode() != -25300) throw e; // errSecItemNotFound
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            KeyPair pair = generator.generateKeyPair();
            byte[] pub = pair.getPublic().getEncoded(), priv = pair.getPrivate().getEncoded();
            if (pub.length != 91) throw new InvalidKeyException();
            record = Arrays.copyOf(pub, pub.length + priv.length);
            System.arraycopy(priv, 0, record, pub.length, priv.length);
            SecItem.add(query().setValue(new SecValue().setData(new NSData(record))).getAttributes()
                .setAccessible(SecAttrAccessible.WhenUnlockedThisDeviceOnly));
            return pair;
        }
        if (record.length <= 91 || record.length > 1024) throw new InvalidKeyException();
        KeyFactory factory = KeyFactory.getInstance("EC");
        return new KeyPair(factory.generatePublic(new X509EncodedKeySpec(Arrays.copyOf(record, 91))),
            factory.generatePrivate(new PKCS8EncodedKeySpec(Arrays.copyOfRange(record, 91, record.length))));
    }
}
