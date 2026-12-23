package port;

import com.github.xpenatan.gdx.teavm.backends.shared.config.AssetFileHandle;
import com.github.xpenatan.gdx.teavm.backends.shared.config.builder.TeaBuilder;
import com.github.xpenatan.gdx.teavm.backends.web.config.backend.WebBackend;
import java.io.File;
import java.nio.file.*;
import org.teavm.vm.TeaVMOptimizationLevel;

public final class CompileWeb {
    public static void main(String[] args) throws Exception {
        WebBackend backend = new WebBackend().setHtmlTitle("The HinterLands");
        new TeaBuilder(backend)
            .addAssets(new AssetFileHandle("build/portable/resources"))
            .addAssets(new AssetFileHandle("build/catalog"))
            .setMainClass("port.WebLauncher")
            .setOutputName("game")
            .setOptimizationLevel(TeaVMOptimizationLevel.SIMPLE)
            .setObfuscated(true)
            .build(new File("build/dist"));
        Path web = Path.of("build/dist/webapp");
        Files.copy(Path.of("saves.js"), web.resolve("saves.js"), StandardCopyOption.REPLACE_EXISTING);
        Files.copy(Path.of("controls.js"), web.resolve("controls.js"), StandardCopyOption.REPLACE_EXISTING);
        Files.copy(Path.of("cloud.js"), web.resolve("cloud.js"), StandardCopyOption.REPLACE_EXISTING);
        Path index = web.resolve("index.html");
        String html = Files.readString(index);
        if (!html.contains("main()")) throw new IllegalStateException("Unexpected TeaVM entry point");
        Files.writeString(index, html.replace("main()", "startHinterlands()")
                .replace("</body>", "<script src=\"cloud.js\"></script><script src=\"controls.js\"></script><script src=\"saves.js\"></script></body>"));
    }
}
