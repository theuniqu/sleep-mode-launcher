package net.sleepmode.sw;

import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.ModContainer;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Какому моду принадлежит класс: ищем файл класса внутри модов. */
public final class Owners {
   private static final List<ModContainer> MODS = new ArrayList<>(FabricLoader.getInstance().getAllMods());
   private static final Map<String, Integer> CACHE = new ConcurrentHashMap<>();

   private Owners() {}

   public static int count() { return MODS.size(); }
   public static int index(ModContainer mod) { return MODS.indexOf(mod); }

   public static int of(String className) {
      int hidden = className.indexOf("$$Lambda"); // лямбда живёт в классе, где написана
      String name = (hidden > 0 ? className.substring(0, hidden) : className).replace('.', '/');
      return CACHE.computeIfAbsent(name, n -> {
         if (n.startsWith("net/minecraft/") || n.startsWith("java/")) return -1;
         for (int i = 0; i < MODS.size(); i++) if (MODS.get(i).findPath(n + ".class").isPresent()) return i;
         return -1;
      });
   }
}
