package port;

import org.objectweb.asm.*;
import org.objectweb.asm.commons.*;
import static org.objectweb.asm.Opcodes.*;

/** TeaVM has one event loop. The APK only needs FIFO operations on this queue. */
final class ApiAdapter extends ClassRemapper {
    ApiAdapter(ClassVisitor target) {
        super(ASM9, target, new SimpleRemapper("java/util/concurrent/ConcurrentLinkedQueue", "java/util/ArrayDeque"));
    }
    @Override protected MethodVisitor createMethodRemapper(MethodVisitor output) {
        return new MethodRemapper(ASM9,output,remapper) {
            @Override public void visitLdcInsn(Object value) {
                // DEX const-class B/Z are primitive literals, not classes named B/Z.
                if (value instanceof Type t && (t.getInternalName().equals("B") || t.getInternalName().equals("Z"))) {
                    visitFieldInsn(GETSTATIC,t.getInternalName().equals("B")?"java/lang/Byte":"java/lang/Boolean","TYPE","Ljava/lang/Class;");
                } else super.visitLdcInsn(value);
            }
            private void api(String method, String desc) {
                super.visitMethodInsn(INVOKESTATIC,"port/BrowserApi",method,desc,false);
            }
            @Override public void visitMethodInsn(int op,String owner,String name,String desc,boolean iface) {
                // Floating labels (including damage and pickups) have no wrap box.
                // In newer libGDX a zero target width wraps after every glyph.
                // Keep the APK's alignment, shader and explicit line breaks.
                if (className.equals("com/ackmi/the_hinterlands/ui/Text")) {
                    if (owner.equals("com/ackmi/basics/ui/FontRef") &&
                            (name.equals("drawMultiLine") || name.equals("drawWrapped"))) name = "draw";
                    if (owner.equals("com/badlogic/gdx/graphics/g2d/GlyphLayout") &&
                            name.equals("<init>") && desc.endsWith("FIZ)V")) {
                        visitInsn(POP);
                        visitInsn(ICONST_0); // measure with wrap=false, too
                    }
                }
                // Kryo passes null for zero constructor arguments. Android accepts
                // that spelling, whereas TeaVM expects an empty parameter array.
                if (className.equals("com/esotericsoftware/kryo/Kryo$DefaultInstantiatorStrategy") &&
                    owner.equals("java/lang/Class") && (name.equals("getConstructor") || name.equals("getDeclaredConstructor"))) {
                    visitInsn(POP); visitInsn(ICONST_0); visitTypeInsn(ANEWARRAY, "java/lang/Class");
                }
                if (className.endsWith("/externalfiles/ExternalAssetManager") && owner.equals("com/esotericsoftware/kryo/Kryo") && name.equals("readObject")) {
                    api("table","(Ljava/lang/Object;Ljava/lang/Object;Ljava/lang/Class;)Ljava/lang/Object;"); return;
                }
                switch (owner + "." + name + desc) {
                case "com/badlogic/gdx/Files.local(Ljava/lang/String;)Lcom/badlogic/gdx/files/FileHandle;":
                    api("local","(Lcom/badlogic/gdx/Files;Ljava/lang/String;)Lcom/badlogic/gdx/files/FileHandle;"); return;
                case "com/badlogic/gdx/Input.setCatchBackKey(Z)V":
                    api("catchBack","(Lcom/badlogic/gdx/Input;Z)V"); return;
                case "java/lang/String.getBytes(II[BI)V":
                    api("copy","(Ljava/lang/String;II[BI)V"); return;
                case "java/lang/String.<init>([BIII)V":
                    api("ascii","([BIII)[B");
                    super.visitMethodInsn(INVOKESPECIAL,owner,name,"([B)V",false); return;
                case "java/lang/ClassLoader.loadClass(Ljava/lang/String;)Ljava/lang/Class;":
                    api("load","(Ljava/lang/ClassLoader;Ljava/lang/String;)Ljava/lang/Class;"); return;
                case "java/lang/Class.getGenericSuperclass()Ljava/lang/reflect/Type;":
                    super.visitMethodInsn(INVOKEVIRTUAL,owner,"getSuperclass","()Ljava/lang/Class;",false); return;
                case "java/lang/reflect/Array.newInstance(Ljava/lang/Class;[I)Ljava/lang/Object;":
                    // Each APK call allocates a rectangular two-dimensional grid.
                    // Emit the same JVM instruction as new T[rows][cols].
                    grid = true; return;
                }
                super.visitMethodInsn(op,owner,name,desc,iface);
            }
            boolean grid;
            @Override public void visitTypeInsn(int op, String type) {
                if (grid && op == CHECKCAST) {
                    if (!type.startsWith("[[")) throw new IllegalStateException(type);
                    grid = false;
                    visitInsn(SWAP); visitInsn(POP);
                    visitInsn(DUP); visitInsn(ICONST_0); visitInsn(IALOAD);
                    visitInsn(SWAP); visitInsn(ICONST_1); visitInsn(IALOAD);
                    visitMultiANewArrayInsn(type,2);
                } else super.visitTypeInsn(op,type);
            }
            @Override public void visitEnd() {
                if (grid) throw new IllegalStateException("Unexpected array allocation");
                super.visitEnd();
            }
        };
    }
}
