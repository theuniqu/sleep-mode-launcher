package net.sleepmode.sw;

import org.objectweb.asm.tree.ClassNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.spongepowered.asm.mixin.MixinEnvironment;
import org.spongepowered.asm.mixin.extensibility.IMixinConfigPlugin;
import org.spongepowered.asm.mixin.extensibility.IMixinInfo;
import org.spongepowered.asm.mixin.transformer.IMixinTransformer;
import org.spongepowered.asm.mixin.transformer.ext.Extensions;
import org.spongepowered.asm.mixin.transformer.ext.IExtension;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Подключает GateExtension к Mixin до загрузки классов игры (так же поступает MixinExtras). */
public final class GatePlugin implements IMixinConfigPlugin {
   public static final Logger LOG = LoggerFactory.getLogger("sleepswitch");
   public static volatile boolean ready = false;

   @Override public void onLoad(String mixinPackage) {
      try {
         Extensions ext = (Extensions) ((IMixinTransformer) MixinEnvironment.getDefaultEnvironment().getActiveTransformer()).getExtensions();
         IExtension gate = new GateExtension();
         ext.add(gate);
         Field active = Extensions.class.getDeclaredField("activeExtensions");
         active.setAccessible(true);
         List<IExtension> list = new ArrayList<>(ext.getActiveExtensions());
         if (!list.contains(gate)) { list.add(gate); active.set(ext, List.copyOf(list)); }
         ready = true;
      } catch (Throwable t) { LOG.error("Выключатели модов недоступны: Mixin устроен иначе", t); }
   }

   @Override public String getRefMapperConfig() { return null; }
   @Override public boolean shouldApplyMixin(String target, String mixin) { return true; }
   @Override public void acceptTargets(Set<String> mine, Set<String> others) {}
   @Override public List<String> getMixins() { return null; }
   @Override public void preApply(String target, ClassNode node, String mixin, IMixinInfo info) {}
   @Override public void postApply(String target, ClassNode node, String mixin, IMixinInfo info) {}
}
