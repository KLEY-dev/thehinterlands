package port;

import org.teavm.extension.spi.reflection.SimpleReflectionPolicy;

/** Preserve data members used by the game's JSON loaders, not arbitrary methods. */
public final class GameReflection extends SimpleReflectionPolicy {
    @Override protected void setup() {
        selectClass("java.util.ArrayList").foundByName()
            .reflectableMethods(method -> method.isConstructor() && withParameterCount(0).test(method));
        selectClasses(type -> type.name().startsWith("com.esotericsoftware.kryo.serializers."))
            .foundByName()
            .reflectableMethods(method -> method.isConstructor());
        selectClasses(type -> type.name().startsWith("com.ackmi.") ||
                             type.name().equals("com.badlogic.gdx.graphics.Color") ||
                             type.name().equals("com.badlogic.gdx.graphics.g2d.TextureRegion") ||
                             type.name().startsWith("com.badlogic.gdx.math."))
            .foundByName()
            .reflectableFields(field -> true)
            .reflectableMethods(method -> method.isConstructor() && withParameterCount(0).test(method));
    }
}
