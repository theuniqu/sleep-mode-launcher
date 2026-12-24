package net.sleepmode.sw;

import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.ContainerObjectSelectionList;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.client.gui.narration.NarratableEntry;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import java.util.List;
import java.util.Locale;

/** Список модов с выключателями. Действует сразу, мир не перезагружается. */
public final class ModsScreen extends Screen {
   private final Screen parent;
   private String query = "";
   private ModList list;

   public ModsScreen(Screen parent) { super(Component.literal("Моды")); this.parent = parent; }

   @Override protected void init() {
      EditBox search = new EditBox(font, width / 2 - 100, 22, 200, 18, Component.literal("Поиск"));
      search.setHint(Component.literal("Поиск…").withStyle(ChatFormatting.DARK_GRAY));
      search.setValue(query);
      search.setResponder(q -> { query = q; list.fill(q); });
      addRenderableWidget(search);
      list = addRenderableWidget(new ModList(minecraft, width, height - 46 - 34, 46));
      list.fill(query);
      addRenderableWidget(Button.builder(Component.literal("Включить все"), b -> {
         for (Catalog.Item i : Catalog.items()) if (Catalog.isOff(i)) Catalog.set(i, true);
         list.fill(query);
      }).bounds(width / 2 - 154, height - 27, 150, 20).build());
      addRenderableWidget(Button.builder(Component.literal("Готово"), b -> onClose()).bounds(width / 2 + 4, height - 27, 150, 20).build());
   }

   @Override public void render(GuiGraphics g, int mx, int my, float dt) {
      super.render(g, mx, my, dt);
      g.drawCenteredString(font, title, width / 2, 8, 0xFFFFFF);
   }
   @Override public void onClose() { minecraft.setScreen(parent); }

   private final class ModList extends ContainerObjectSelectionList<Row> {
      ModList(Minecraft mc, int w, int h, int y) { super(mc, w, h, y, 26); }
      void fill(String q) {
         String s = q.toLowerCase(Locale.ROOT).trim();
         replaceEntries(Catalog.items().stream().filter(i -> i.name().toLowerCase(Locale.ROOT).contains(s) || i.id().contains(s)).map(Row::new).toList());
         setScrollAmount(0);
      }
      @Override public int getRowWidth() { return Math.min(380, ModsScreen.this.width - 40); }
      @Override protected int getScrollbarPosition() { return getRowRight() + 8; }
   }

   private final class Row extends ContainerObjectSelectionList.Entry<Row> {
      private final Catalog.Item item;
      private final Button button;

      Row(Catalog.Item item) {
         this.item = item;
         button = Button.builder(label(), b -> { Catalog.set(item, Catalog.isOff(item)); b.setMessage(label()); }).size(item.reason() == null ? 60 : 92, 20).build();
         button.active = item.reason() == null;
         if (item.reason() != null) button.setTooltip(Tooltip.create(Component.literal(item.reason() + ". Выключить можно только с перезаходом: закройте игру и отключите мод в лаунчере, в сборке.")));
      }
      private Component label() {
         if (item.reason() != null) return Component.literal("С перезаходом").withStyle(ChatFormatting.GOLD);
         return Catalog.isOff(item) ? Component.literal("Выкл").withStyle(ChatFormatting.RED) : Component.literal("Вкл").withStyle(ChatFormatting.GREEN);
      }

      @Override public void render(GuiGraphics g, int index, int top, int left, int w, int h, int mx, int my, boolean hover, float dt) {
         int text = w - button.getWidth() - 14;
         boolean live = item.reason() == null;
         g.drawString(font, font.plainSubstrByWidth(item.name(), text), left + 2, top + 2, live ? 0xFFFFFF : 0xA0A0A0);
         g.drawString(font, font.plainSubstrByWidth(live ? item.version() : item.reason(), text), left + 2, top + 12, 0x808080);
         button.setPosition(left + w - button.getWidth() - 6, top + 1);
         button.render(g, mx, my, dt);
      }
      @Override public List<? extends GuiEventListener> children() { return List.of(button); }
      @Override public List<? extends NarratableEntry> narratables() { return List.of(button); }
   }
}
