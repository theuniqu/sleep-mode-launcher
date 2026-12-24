package net.sleepmode.swtest;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.screens.options.OptionsScreen;
import net.minecraft.core.BlockPos;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.sleepmode.sw.*;

/** Сам проходит проверку в живой игре, пишет SWTEST-строки в лог и закрывается. */
public class SwTest implements ClientModInitializer {
   static int events = 0, step = 0, wait = 60;
   static boolean busy = false; // создание мира само крутит очередь задач
   static final Victim V = new Victim();
   static String before; static int e0, p1, p2;

   static void log(String s) { System.out.println("SWTEST " + s); }
   static void check(String what, boolean ok) { log((ok ? "OK   " : "СБОЙ ") + what); }
   static Catalog.Item item(String id) { return Catalog.items().stream().filter(i -> i.id().equals(id)).findFirst().orElseThrow(); }
   static int particles(Minecraft mc) { return Integer.parseInt(mc.particleEngine.countParticles()); }
   static void shot(Minecraft mc, String n) { Screenshot.grab(mc.gameDirectory, n, mc.getMainRenderTarget(), c -> {}); }

   @Override public void onInitializeClient() {
      ClientTickEvents.END_CLIENT_TICK.register(mc -> events++);          // этот слушатель должен глохнуть
      Thread t = new Thread(() -> { while (true) { try { Thread.sleep(50); } catch (InterruptedException e) { return; }
         Minecraft mc = Minecraft.getInstance(); if (mc != null) mc.execute(() -> { if (busy) return; busy = true; try { run(mc); } catch (Throwable x) { log("СБОЙ " + x); x.printStackTrace(); mc.stop(); } finally { busy = false; } }); } }, "swtest");
      t.setDaemon(true); t.start();
   }

   static void run(Minecraft mc) {
      if (wait-- > 0) return;
      wait = 10;
      switch (step) {
         case 0 -> { if (!(mc.screen instanceof TitleScreen) || mc.getOverlay() != null) { if (mc.getOverlay() == null) mc.setScreen(new TitleScreen()); return; }
            check("подключение к Mixin", GatePlugin.ready);
            for (Catalog.Item i : Catalog.items()) log("мод " + i.id() + ": " + (i.reason() == null ? "на ходу" : i.reason()));
            before = V.all(); log("включён:  " + before);
            Catalog.set(item("swtest"), false); String off = V.all(); log("выключен: " + off);
            check("все виды перехватов заглушены", off.equals("чисто 1 a2 1 7 3.0 5 [чисто] 6.0 чисто true"));
            check("перехват конструктора работает и у выключенного", new Victim().made.equals("да"));
            e0 = events; }
         case 1 -> { check("слушатель события молчит (" + (events - e0) + ")", events == e0);
            Catalog.set(item("swtest"), true); check("после включения всё как было", V.all().equals(before)); e0 = events; }
         case 2 -> { check("слушатель снова работает (" + (events - e0) + ")", events > e0); mc.setScreen(new OptionsScreen(new TitleScreen(), mc.options)); }
         case 3 -> { shot(mc, "options.png"); mc.setScreen(new ModsScreen(mc.screen)); }
         case 4 -> { shot(mc, "mods.png");
            mc.createWorldOpenFlows().createFreshLevel("sw" + System.currentTimeMillis(), new LevelSettings("sw", GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), WorldDataConfiguration.DEFAULT),
               new WorldOptions(1, false, false), WorldPresets::createNormalWorldDimensions, mc.screen); wait = 100; }
         case 5 -> { if (mc.level == null || mc.player == null || mc.screen != null) { if (mc.level != null && mc.screen instanceof net.minecraft.client.gui.screens.PauseScreen) mc.setScreen(null); return; } mc.options.pauseOnLostFocus = false; mc.particleEngine.setLevel(mc.level); wait = 3; }
         case 6 -> { mc.particleEngine.setLevel(mc.level); burst(mc); wait = 1; }
         case 7 -> { p1 = particles(mc); Catalog.set(item("sleepfx"), false); mc.particleEngine.setLevel(mc.level); burst(mc); wait = 1; }
         case 8 -> { p2 = particles(mc); log("частиц: SleepFX включён " + p1 + ", выключен " + p2); check("SleepFX выключился в мире без перезахода", p2 < p1 * 0.8); mc.setScreen(new ModsScreen(null)); }
         case 9 -> { shot(mc, "world_mods.png"); Catalog.set(item("sleepfx"), true); mc.setScreen(null); mc.particleEngine.setLevel(mc.level); burst(mc); wait = 1; }
         case 10 -> { int p3 = particles(mc); check("SleepFX включился обратно (" + p3 + ")", p3 > p2 * 1.2); log("КОНЕЦ"); mc.stop(); }
         default -> { return; }
      }
      step++;
   }
   static void burst(Minecraft mc) { BlockPos p = mc.player.blockPosition().relative(mc.player.getDirection(), 3); for (int i = 0; i < 10; i++) mc.levelRenderer.levelEvent(2001, p, Block.getId(Blocks.DIAMOND_ORE.defaultBlockState())); }
}
