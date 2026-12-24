package net.sleepmode.sw;

import java.util.Arrays;
import java.util.regex.Pattern;

/** Отбор слушателей событий по владельцу. */
public final class Listeners {
   /** Одноразовые события (загрузка, регистрация, вход на сервер): их пропуск сломал бы мод после включения. */
   private static final Pattern KEEP = Pattern.compile("Lifecycle|Registration|Registry|Registrar|Reload|Connection|Networking|Load|Command|Tooltip.*Component");

   private Listeners() {}

   public static <T> T[] enabled(T[] all) {
      if (!Gate.any() || all.length == 0 || once(all)) return all;
      T[] out = Arrays.copyOf(all, all.length);
      int n = 0;
      for (T h : all) if (!Gate.off(Owners.of(h.getClass().getName()))) out[n++] = h;
      return n == all.length ? all : Arrays.copyOf(out, n);
   }

   private static boolean once(Object[] all) { return KEEP.matcher(all.getClass().getComponentType().getName()).find(); }
}
