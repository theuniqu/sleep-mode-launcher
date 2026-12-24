package net.sleepmode.sw;

import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/** Состояние выключателей. off(int) вызывается из вшитых проверок в начале чужих перехватов, поэтому очень простой. */
public final class Gate {
   /** Событие Fabric, которое умеет пересобрать список слушателей. */
   public interface Rebuildable { void sleepswitch$rebuild(); }

   private static volatile boolean[] off = new boolean[0];
   private static final Set<Rebuildable> EVENTS = Collections.synchronizedSet(Collections.newSetFromMap(new WeakHashMap<>()));

   private Gate() {}

   public static boolean off(int owner) { boolean[] o = off; return owner >= 0 && owner < o.length && o[owner]; }
   public static boolean any() { for (boolean b : off) if (b) return true; return false; }
   public static void track(Rebuildable event) { EVENTS.add(event); }

   /** Новый набор выключенных модов (по номерам из Owners). Вызывать из потока игры между кадрами. */
   public static void apply(Set<Integer> owners) {
      boolean[] next = new boolean[Owners.count()];
      for (int i : owners) next[i] = true;
      off = next;
      Rebuildable[] all;
      synchronized (EVENTS) { all = EVENTS.toArray(new Rebuildable[0]); }
      for (Rebuildable e : all) if (e != null) e.sleepswitch$rebuild();
   }
}
