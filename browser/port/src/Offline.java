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
        if (owner.endsWith("/networking2/Cloud")) return name.equals("open");
        if (owner.endsWith("/networking2/Auth")) return !name.equals("<clinit>");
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
