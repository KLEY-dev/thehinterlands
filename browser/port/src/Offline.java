package port;

import java.io.*;
import java.util.jar.*;
import org.objectweb.asm.*;
import static org.objectweb.asm.Opcodes.*;

/** Browser build only: reject unavailable native transports at their boundary.
 * Never report a successful connection or synthesize a login. */
public final class Offline {
    static boolean unavailable(String owner, String name) {
        // Only this developer test screen uses native Box2D. Gameplay uses ObjectPhysical20.
        if (owner.endsWith("/ui/PhysicsTestingScreen")) return !name.equals("<clinit>");
        if (owner.startsWith("com/esotericsoftware/reflectasm/")) return name.equals("get");
        if (owner.equals("com/esotericsoftware/kryonet/Client") || owner.equals("com/esotericsoftware/kryonet/Server"))
            return !name.equals("<clinit>");
        if (owner.endsWith("/MenuMultiPlayer$1") || owner.endsWith("/ServerMultiPlayerKryo$2")) return name.equals("run");
        return owner.endsWith("/PortMapper") && !name.startsWith("<");
    }
    static byte[] adapt(byte[] original) {
        ClassReader reader = new ClassReader(original);
        ClassWriter writer = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
        reader.accept(new ClassVisitor(ASM9,new ApiAdapter(writer)) {
            @Override public MethodVisitor visitMethod(int flags, String name, String desc, String signature, String[] exceptions) {
                MethodVisitor method = super.visitMethod(flags,name,desc,signature,exceptions);
                String cls = reader.getClassName();
                if (cls.equals("com/ackmi/basics/common/Game") && name.equals("render")) {
                    // Android assumes frames last >=14ms. Preserve the 200ms stall cap,
                    // but don't advance every 144 Hz frame by twice its actual duration.
                    return new MethodVisitor(ASM9, method) {
                        @Override public void visitLdcInsn(Object value) {
                            super.visitLdcInsn(Float.valueOf(.014f).equals(value) ? Float.valueOf(0f) : value);
                        }
                    };
                }
                // Scale HUD measurements before the APK lays out buttons, icons and hit tests.
                boolean pad = cls.endsWith("/ingame/GameUI");
                boolean slots = cls.endsWith("/inventory/QuickSelectButtons") && name.equals("CreateButtons");
                if ((pad && !name.equals("UpdatePlayButtons")) || slots) {
                    return new MethodVisitor(ASM9, method) {
                        @Override public void visitMethodInsn(int op, String owner, String call, String descriptor, boolean itf) {
                            super.visitMethodInsn(op, owner, call, descriptor, itf);
                            if (owner.endsWith("/UISolver") && call.equals(slots ? "GetMinComfortableTouchableSize" : "GetBestInGameButtonSize"))
                                super.visitMethodInsn(INVOKESTATIC, "com/ackmi/basics/common/BrowserSettings", "scale", "(F)F", false);
                        }
                    };
                }
                boolean buttons = cls.endsWith("/ingame/GameUI") && name.equals("UpdatePlayButtons");
                boolean world = cls.endsWith("/ui/InteractWithWorldUI") && name.equals("UpdateInputInteractWorld");
                if (buttons || world) {
                    return new MethodVisitor(ASM9, method) {
                        @Override public void visitMethodInsn(int op, String owner, String call, String descriptor, boolean itf) {
                            if (world && op == INVOKEINTERFACE && owner.equals("com/badlogic/gdx/Input") &&
                                    call.equals("isButtonPressed") && descriptor.equals("(I)Z")) {
                                super.visitMethodInsn(INVOKESTATIC, "com/ackmi/the_hinterlands/ingame/Desktop",
                                    "worldButtonPressed", "(Lcom/badlogic/gdx/Input;I)Z", false);
                                return;
                            }
                            super.visitMethodInsn(op, owner, call, descriptor, itf);
                        }
                        @Override public void visitFieldInsn(int op, String owner, String field, String type) {
                            super.visitFieldInsn(op, owner, field, type);
                            if ((buttons && op == GETFIELD && field.equals("down")) ||
                                (world && op == GETSTATIC && field.equals("controls_on_screen"))) {
                                super.visitMethodInsn(INVOKESTATIC, "com/ackmi/the_hinterlands/ingame/Desktop",
                                    buttons ? "blockDown" : "touchControls", "(Ljava/lang/Boolean;)Ljava/lang/Boolean;", false);
                            }
                        }
                    };
                }
                // The old iterative fitter can stop at a scale that still wraps a name
                // one character at a time. Measure the unbroken label before drawing.
                if (cls.equals("com/ackmi/basics/ui/TextFitToContainer") && name.equals("ScaleWrapped")) {
                    method.visitCode();
                    method.visitVarInsn(ALOAD, 0);
                    method.visitMethodInsn(INVOKESTATIC, "port/BrowserApi", "fitLabel", "(L" + cls + ";)V", false);
                    method.visitInsn(RETURN);
                    method.visitMaxs(0, 0);
                    method.visitEnd();
                    return null;
                }
                // Some UI labels have no usable wrapping box. Newer libGDX
                // splits even a single word into glyphs when given a tiny width.
                if (cls.equals("com/ackmi/basics/ui/FontRef") && name.equals("drawWrapped")) {
                    return new MethodVisitor(ASM9, method) {
                        @Override public void visitCode() {
                            super.visitCode();
                            visitVarInsn(ALOAD, 0);
                            visitVarInsn(ALOAD, 2);
                            visitVarInsn(FLOAD, 5);
                            visitMethodInsn(INVOKESTATIC, "port/BrowserApi", "wrapWidth",
                                "(Lcom/ackmi/basics/ui/FontRef;Ljava/lang/CharSequence;F)F", false);
                            visitVarInsn(FSTORE, 5);
                        }
                    };
                }
                // Browser tabs cannot enumerate the device's LAN interfaces.
                if (reader.getClassName().endsWith("/MenuMultiPlayer") && name.equals("GuessIPAddress")) {
                    method.visitCode();
                    method.visitInsn(RETURN);
                    method.visitMaxs(0,0);
                    method.visitEnd();
                    return null;
                }
                // Android ships with the blocking main-menu shortcut. Use the
                // game's own incremental loader instead, not Thread.sleep on RAF.
                if (reader.getClassName().equals("com/ackmi/basics/common/Game") && name.equals("<clinit>")) {
                    return new MethodVisitor(ASM9,method) {
                        @Override public void visitFieldInsn(int op, String owner, String field, String type) {
                            if (op == GETSTATIC && field.equals("TESTING_MAIN_MENU")) field = "TESTING_NOT";
                            super.visitFieldInsn(op, owner, field, type);
                        }
                    };
                }
                if (reader.getClassName().contains("/Localization") && name.equals("readFile") && desc.equals("(Ljava/lang/String;)Ljava/lang/String;")) {
                    method.visitCode();
                    method.visitVarInsn(ALOAD,1);
                    method.visitMethodInsn(INVOKESTATIC,"port/BrowserApi","readFile",desc,false);
                    method.visitInsn(ARETURN);
                    method.visitMaxs(0,0);
                    method.visitEnd();
                    return null;
                }
                if ((flags & (ACC_ABSTRACT | ACC_NATIVE)) != 0 || !unavailable(reader.getClassName(),name)) return method;
                method.visitCode();
                method.visitTypeInsn(NEW,"java/lang/UnsupportedOperationException");
                method.visitInsn(DUP);
                method.visitLdcInsn("Unavailable JVM service: " + reader.getClassName() + "." + name);
                method.visitMethodInsn(INVOKESPECIAL,"java/lang/UnsupportedOperationException","<init>","(Ljava/lang/String;)V",false);
                method.visitInsn(ATHROW);
                method.visitMaxs(0,0);
                method.visitEnd();
                return null;
            }
        },0);
        return writer.toByteArray();
    }
    public static void main(String[] args) throws IOException {
        try (JarInputStream in = new JarInputStream(new FileInputStream(args[0]));
             JarOutputStream out = new JarOutputStream(new FileOutputStream(args[1]))) {
            for (JarEntry entry; (entry=in.getNextJarEntry()) != null;) {
                out.putNextEntry(new JarEntry(entry.getName()));
                byte[] bytes = in.readAllBytes();
                out.write(entry.getName().endsWith(".class") ? adapt(bytes) : bytes);
            }
        }
    }
}
