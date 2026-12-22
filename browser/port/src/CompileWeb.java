package port;

import com.github.xpenatan.gdx.teavm.backends.shared.config.AssetFileHandle;
import com.github.xpenatan.gdx.teavm.backends.shared.config.builder.TeaBuilder;
import com.github.xpenatan.gdx.teavm.backends.web.config.backend.WebBackend;
import java.io.File;
import org.teavm.vm.TeaVMOptimizationLevel;

public final class CompileWeb {
    public static void main(String[] args) {
        WebBackend backend = new WebBackend().setHtmlTitle("The HinterLands");
        new TeaBuilder(backend)
            .addAssets(new AssetFileHandle("../../ios/build/portable/resources"))
            .setMainClass("port.WebLauncher")
            .setOutputName("game")
            .setOptimizationLevel(TeaVMOptimizationLevel.SIMPLE)
            .setObfuscated(false)
            .build(new File("build/dist"));
    }
}
