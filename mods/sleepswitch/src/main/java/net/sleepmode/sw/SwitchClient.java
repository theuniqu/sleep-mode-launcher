package net.sleepmode.sw;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.toasts.SystemToast;
import net.minecraft.client.gui.screens.options.OptionsScreen;
import net.minecraft.network.chat.Component;

/** Кнопка «Моды» в настройках игры. */
public final class SwitchClient implements ClientModInitializer {
   private static boolean restored = false;

   @Override public void onInitializeClient() {
      // выбор применяем на первом тике: к этому времени все моды уже запустились
      ClientTickEvents.START_CLIENT_TICK.register(mc -> {
         if (restored) return;
         restored = true;
         if (Catalog.restore()) SystemToast.add(mc.getToasts(), SystemToast.SystemToastId.PERIODIC_NOTIFICATION, Component.literal("Все моды снова включены"), Component.literal("Прошлая игра закончилась ошибкой"));
      });
      ScreenEvents.AFTER_INIT.register((mc, screen, w, h) -> {
         if (screen instanceof OptionsScreen) Screens.getButtons(screen).add(Button.builder(Component.literal("Моды: вкл/выкл"), b -> mc.setScreen(new ModsScreen(screen))).bounds(w - 106, 6, 100, 20).build());
      });
   }
}
