package net.sleepmode.sw;

import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.*;
import org.spongepowered.asm.mixin.MixinEnvironment;
import org.spongepowered.asm.mixin.transformer.ext.IExtension;
import org.spongepowered.asm.mixin.transformer.ext.ITargetClassContext;
import org.spongepowered.asm.mixin.transformer.meta.MixinMerged;
import org.spongepowered.asm.util.Annotations;

/** В начало каждого чужого перехвата вшивает «если мод выключен — вести себя так, будто перехвата нет». */
public final class GateExtension implements IExtension, Opcodes {
   private static final String GATE = "net/sleepmode/sw/Gate";
   private static final String OPERATION = "Lcom/llamalad7/mixinextras/injector/wrapoperation/Operation;";

   @Override public boolean checkActive(MixinEnvironment environment) { return true; }
   @Override public void preApply(ITargetClassContext context) {}
   @Override public void export(MixinEnvironment env, String name, boolean force, ClassNode node) {}

   @Override public void postApply(ITargetClassContext context) {
      for (MethodNode m : context.getClassNode().methods) {
         try {
            AnnotationNode merged = Annotations.getVisible(m, MixinMerged.class);
            if (merged == null || (m.access & (ACC_ABSTRACT | ACC_NATIVE)) != 0) continue;
            String mixin = Annotations.getValue(merged, "mixin");
            int owner = mixin == null ? -1 : Owners.of(mixin);
            if (owner < 0 || mixin.startsWith("net.sleepmode.sw.")) continue;
            InsnList skip = skip(context.getClassNode(), m);
            if (skip == null) continue;
            LabelNode on = new LabelNode();
            InsnList head = new InsnList();
            head.add(new LdcInsnNode(owner));
            head.add(new MethodInsnNode(INVOKESTATIC, GATE, "off", "(I)Z", false));
            head.add(new JumpInsnNode(IFEQ, on));
            head.add(skip);
            head.add(on);
            head.add(new FrameNode(F_SAME, 0, null, 0, null));
            m.instructions.insert(head);
            m.maxStack = Math.max(m.maxStack, 8);
         } catch (RuntimeException e) { GatePlugin.LOG.warn("Пропущен перехват {}: {}", m.name, e.toString()); }
      }
   }

   /** Поведение «перехвата нет» для каждого вида; null — выключить нельзя. */
   private static InsnList skip(ClassNode owner, MethodNode m) {
      int cut = m.name.indexOf('$');
      if (cut <= 0) return null;
      Type ret = Type.getReturnType(m.desc);
      Type[] args = Type.getArgumentTypes(m.desc);
      int first = (m.access & ACC_STATIC) != 0 ? 0 : 1;
      InsnList out = new InsnList();
      switch (m.name.substring(0, cut)) {
         case "handler" -> { // @Inject; в конструкторах не трогаем: там мод заводит свои поля
            if (ret != Type.VOID_TYPE || inConstructor(owner, m)) return null;
            out.add(new InsnNode(RETURN));
         }
         case "args" -> { if (ret != Type.VOID_TYPE) return null; out.add(new InsnNode(RETURN)); }
         case "modify", "localvar", "constant", "modifyExpressionValue", "modifyReturnValue", "modifyReceiver" -> {
            if (args.length == 0 || !args[0].equals(ret)) return null;
            out.add(new VarInsnNode(ret.getOpcode(ILOAD), first));
            out.add(new InsnNode(ret.getOpcode(IRETURN)));
         }
         case "wrapWithCondition" -> { if (ret != Type.BOOLEAN_TYPE) return null; out.add(new InsnNode(ICONST_1)); out.add(new InsnNode(IRETURN)); }
         case "wrapOperation", "wrapMethod" -> {
            int op = -1;
            for (int i = 0; i < args.length; i++) if (args[i].getDescriptor().equals(OPERATION)) { op = i; break; }
            if (op < 0) return null;
            int slot = first; int[] slots = new int[op + 1];
            for (int i = 0; i <= op; i++) { slots[i] = slot; slot += args[i].getSize(); }
            out.add(new VarInsnNode(ALOAD, slots[op]));
            out.add(new LdcInsnNode(op));
            out.add(new TypeInsnNode(ANEWARRAY, "java/lang/Object"));
            for (int i = 0; i < op; i++) {
               out.add(new InsnNode(DUP));
               out.add(new LdcInsnNode(i));
               out.add(new VarInsnNode(args[i].getOpcode(ILOAD), slots[i]));
               box(out, args[i]);
               out.add(new InsnNode(AASTORE));
            }
            out.add(new MethodInsnNode(INVOKEINTERFACE, Type.getType(OPERATION).getInternalName(), "call", "([Ljava/lang/Object;)Ljava/lang/Object;", true));
            unboxReturn(out, ret);
         }
         default -> { return null; }
      }
      return out;
   }

   /** Перехват вызывается из конструктора или статического блока. */
   private static boolean inConstructor(ClassNode owner, MethodNode handler) {
      for (MethodNode m : owner.methods) {
         if (!m.name.equals("<init>") && !m.name.equals("<clinit>")) continue;
         for (AbstractInsnNode n : m.instructions) if (n instanceof MethodInsnNode c && c.name.equals(handler.name) && c.desc.equals(handler.desc)) return true;
      }
      return false;
   }

   private static String wrapper(Type t) {
      return switch (t.getSort()) {
         case Type.BOOLEAN -> "java/lang/Boolean"; case Type.CHAR -> "java/lang/Character"; case Type.BYTE -> "java/lang/Byte";
         case Type.SHORT -> "java/lang/Short"; case Type.INT -> "java/lang/Integer"; case Type.LONG -> "java/lang/Long";
         case Type.FLOAT -> "java/lang/Float"; case Type.DOUBLE -> "java/lang/Double"; default -> null;
      };
   }
   private static void box(InsnList out, Type t) {
      String w = wrapper(t);
      if (w != null) out.add(new MethodInsnNode(INVOKESTATIC, w, "valueOf", "(" + t.getDescriptor() + ")L" + w + ";", false));
   }
   private static void unboxReturn(InsnList out, Type t) {
      if (t == Type.VOID_TYPE) { out.add(new InsnNode(POP)); out.add(new InsnNode(RETURN)); return; }
      String w = wrapper(t);
      out.add(new TypeInsnNode(CHECKCAST, w != null ? w : t.getInternalName()));
      if (w != null) out.add(new MethodInsnNode(INVOKEVIRTUAL, w, t.getClassName() + "Value", "()" + t.getDescriptor(), false));
      out.add(new InsnNode(t.getOpcode(IRETURN)));
   }
}
