package port;

import com.badlogic.gdx.utils.Json;
import com.esotericsoftware.kryo.Kryo;
import com.esotericsoftware.kryo.io.Input;
import java.nio.file.*;

/** Read static tables with the APK's own Kryo on the build JVM. TeaVM's
 * reflection ordering isn't binary-compatible. No hand-authored game data. */
public final class Catalog {
    public static void main(String[] args) throws Exception {
        export("tiles", "Tiles$Tile_2015_30_04");
        export("items", "Items$Item_2015_30_04");
    }
    static void export(String key, String cls) throws Exception {
        Path folder = Path.of("../../ios/build/portable/resources/assets/data/bin");
        Class<?> type = Class.forName("[Lcom.ackmi.the_hinterlands.externalfiles." + cls + ";");
        Input input = new Input(Files.readAllBytes(folder.resolve(key + ".bin")));
        Object data = new Kryo().readObject(input, type);
        Json json = new Json();
        json.setUsePrototypes(false);
        json.setTypeName(null);
        String encoded = json.toJson(data, type);
        if (!encoded.equals(json.toJson(json.fromJson(type, encoded), type)))
            throw new IllegalStateException("Lossy conversion of " + key);
        Files.createDirectories(Path.of("build/catalog"));
        Files.writeString(Path.of("build/catalog/" + key + ".json"), encoded);
    }
}
