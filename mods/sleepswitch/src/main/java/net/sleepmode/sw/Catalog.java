package net.sleepmode.sw;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.ModContainer;
import net.fabricmc.loader.api.metadata.ModDependency;
import net.minecraft.client.Minecraft;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Stream;

/** Список модов для экрана: что можно глушить на ходу, а что нет и почему. */
public final class Catalog {
   /** reason == null — выключается на ходу. */
   public record Item(ModContainer mod, String id, String name, String version, String reason, Set<Integer> owners) {}

   private static final Set<String> SYSTEM = Set.of("minecraft", "java", "fabricloader", "fabric-api", "mixinextras", "sleepswitch");
   /** Реестры без следа в мире: звук или частица сами по себе не мешают. */
   private static final Set<String> HARMLESS = Set.of("sound_event", "particle_type", "creative_mode_tab");
   private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
   private static final Path FILE = FabricLoader.getInstance().getConfigDir().resolve("sleepswitch.json");

   private static List<Item> items;
   private static final Set<String> OFF = new TreeSet<>();

   private Catalog() {}

   public static synchronized List<Item> items() { if (items == null) items = scan(); return items; }
   public static boolean isOff(Item i) { return OFF.contains(i.id()); }

   /** Переключает мод сразу. Графика мира перестраивается, чтобы изменения были видны. */
   public static void set(Item item, boolean on) {
      if (item.reason() != null) return;
      if (on) OFF.remove(item.id()); else OFF.add(item.id());
      apply();
      save();
      Minecraft mc = Minecraft.getInstance();
      if (mc.level != null) mc.levelRenderer.allChanged();
   }

   private static void apply() {
      Set<Integer> owners = new HashSet<>();
      for (Item i : items()) if (OFF.contains(i.id())) owners.addAll(i.owners());
      Gate.apply(owners);
   }

   /** Выбор с прошлого раза. Если прошлая игра упала, все моды снова включены: вдруг виноват выключатель. true — выбор сброшен. */
   public static boolean restore() {
      if (!Files.isRegularFile(FILE)) return false;
      try {
         JsonObject saved = JsonParser.parseString(Files.readString(FILE)).getAsJsonObject();
         if (crashedSince(Files.getLastModifiedTime(FILE).toMillis())) { save(); return !saved.getAsJsonArray("off").isEmpty(); }
         Set<String> live = new HashSet<>();
         for (Item i : items()) if (i.reason() == null) live.add(i.id());
         for (JsonElement e : saved.getAsJsonArray("off")) if (live.contains(e.getAsString())) OFF.add(e.getAsString());
         if (!OFF.isEmpty()) apply();
         save(); // метка времени этого запуска: по ней следующий запуск узнает о падении
      } catch (IOException | RuntimeException e) { GatePlugin.LOG.warn("Не прочитан {}: {}", FILE, e.toString()); }
      return false;
   }

   private static boolean crashedSince(long time) throws IOException {
      Path dir = FabricLoader.getInstance().getGameDir().resolve("crash-reports");
      if (!Files.isDirectory(dir)) return false;
      try (Stream<Path> s = Files.list(dir)) { return s.anyMatch(p -> p.toFile().lastModified() > time); }
   }

   private static void save() {
      JsonObject o = new JsonObject();
      o.add("off", GSON.toJsonTree(OFF));
      try { Files.createDirectories(FILE.getParent()); Files.writeString(FILE, GSON.toJson(o)); }
      catch (IOException e) { GatePlugin.LOG.warn("Не сохранён {}: {}", FILE, e.toString()); }
   }

   // ——— разбор модов ———

   private static List<Item> scan() {
      Collection<ModContainer> all = FabricLoader.getInstance().getAllMods();
      Set<String> content = contentNamespaces();
      List<Item> out = new ArrayList<>();
      for (ModContainer mod : all) {
         String id = mod.getMetadata().getId();
         if (SYSTEM.contains(id) || id.startsWith("fabric-") || mod.getContainingMod().isPresent() || "builtin".equals(mod.getMetadata().getType())) continue;
         List<ModContainer> family = family(mod, all);
         Set<Integer> owners = new HashSet<>();
         for (ModContainer m : family) owners.add(Owners.index(m));
         out.add(new Item(mod, id, mod.getMetadata().getName(), mod.getMetadata().getVersion().getFriendlyString(), reason(mod, family, all, content), owners));
      }
      out.sort(Comparator.comparing((Item i) -> i.reason() != null).thenComparing(i -> i.name().toLowerCase(Locale.ROOT)));
      return List.copyOf(out);
   }

   /** Мод и вложенные в него, кроме общих библиотек, которые нужны кому-то ещё. */
   private static List<ModContainer> family(ModContainer root, Collection<ModContainer> all) {
      List<ModContainer> in = new ArrayList<>(List.of(root));
      Deque<ModContainer> queue = new ArrayDeque<>(root.getContainedMods());
      while (!queue.isEmpty()) {
         ModContainer m = queue.poll();
         queue.addAll(m.getContainedMods());
         String id = m.getMetadata().getId();
         if (!id.startsWith("fabric-") && !SYSTEM.contains(id)) in.add(m);
      }
      in.removeIf(m -> m != root && users(m, all).stream().anyMatch(u -> !in.contains(u)));
      return in;
   }

   private static List<ModContainer> users(ModContainer lib, Collection<ModContainer> all) {
      Set<String> names = new HashSet<>(lib.getMetadata().getProvides());
      names.add(lib.getMetadata().getId());
      List<ModContainer> out = new ArrayList<>();
      for (ModContainer m : all) for (ModDependency d : m.getMetadata().getDependencies())
         if (d.getKind() == ModDependency.Kind.DEPENDS && names.contains(d.getModId())) { out.add(m); break; }
      return out;
   }

   private static String reason(ModContainer mod, List<ModContainer> family, Collection<ModContainer> all, Set<String> content) {
      if (!GatePlugin.ready) return "Выключатели не подключились к игре";
      for (ModContainer user : users(mod, all)) if (!family.contains(user)) return "Нужен моду «" + user.getMetadata().getName() + "»";
      for (ModContainer m : family) {
         if (content.contains(m.getMetadata().getId())) return "Добавляет предметы, блоки или мобов";
         for (Path root : m.getRootPaths()) {
            if (hasWorldgen(root)) return "Меняет генерацию мира";
            for (String ns : list(root.resolve("assets"))) if (content.contains(ns)) return "Добавляет предметы, блоки или мобов";
         }
         String hard = hardMixin(m);
         if (hard != null) return hard;
      }
      return null;
   }

   private static Set<String> contentNamespaces() {
      Set<String> ns = new HashSet<>();
      BuiltInRegistries.REGISTRY.entrySet().forEach(e -> {
         if (HARMLESS.contains(e.getKey().location().getPath())) return;
         for (ResourceLocation id : e.getValue().keySet()) ns.add(id.getNamespace());
      });
      ns.removeAll(Set.of("minecraft", "brigadier", "c", "fabric"));
      return ns;
   }

   private static List<String> list(Path dir) {
      if (!Files.isDirectory(dir)) return List.of();
      try (Stream<Path> s = Files.list(dir)) { return s.map(p -> p.getFileName().toString().replace("/", "")).toList(); } catch (IOException e) { return List.of(); }
   }
   private static boolean hasWorldgen(Path root) {
      for (String ns : list(root.resolve("data"))) for (String d : list(root.resolve("data").resolve(ns))) if (d.equals("worldgen") || d.startsWith("dimension")) return true;
      return false;
   }

   /** Перехваты, которые заменяют код игры целиком: заглушить их нечем, исходный код уже вырезан. */
   private static String hardMixin(ModContainer mod) {
      try {
         Optional<Path> meta = mod.findPath("fabric.mod.json");
         if (meta.isEmpty()) return null;
         JsonObject json = JsonParser.parseString(Files.readString(meta.get())).getAsJsonObject();
         if (!json.has("mixins")) return null;
         for (JsonElement e : json.getAsJsonArray("mixins")) {
            String name = e.isJsonObject() ? e.getAsJsonObject().get("config").getAsString() : e.getAsString();
            Optional<Path> cfg = mod.findPath(name);
            if (cfg.isEmpty()) continue;
            JsonObject c = JsonParser.parseString(Files.readString(cfg.get())).getAsJsonObject();
            if (!c.has("package")) continue;
            Optional<Path> dir = mod.findPath(c.get("package").getAsString().replace('.', '/')); // весь пакет: часть списка мод может добавлять сам
            if (dir.isEmpty()) continue;
            try (Stream<Path> s = Files.walk(dir.get())) {
               for (Path p : (Iterable<Path>) s.filter(x -> x.toString().endsWith(".class"))::iterator) {
                  String bytes = new String(Files.readAllBytes(p), StandardCharsets.ISO_8859_1);
                  if (bytes.contains("Lorg/spongepowered/asm/mixin/Overwrite;") || bytes.contains("Lorg/spongepowered/asm/mixin/injection/Redirect;")) return "Заменяет код самой игры";
               }
            }
         }
         return null;
      } catch (IOException | RuntimeException e) { return "Не удалось разобрать мод"; }
   }
}
