package net.sleepmode.sw.mixin;

import net.fabricmc.fabric.api.event.Event;
import net.sleepmode.sw.Gate;
import net.sleepmode.sw.Listeners;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

import java.util.function.Function;

/** События Fabric: слушатели выключенных модов временно выпадают из списка, порядок остальных не меняется. */
@Mixin(targets = "net.fabricmc.fabric.impl.base.event.ArrayBackedEvent", remap = false)
public abstract class ArrayBackedEventMixin<T> extends Event<T> implements Gate.Rebuildable {
   @Shadow @Final private Function<T[], T> invokerFactory;
   @Shadow private T[] handlers;

   @Inject(method = "<init>", at = @At("TAIL"))
   private void sleepswitch$track(CallbackInfo ci) { Gate.track(this); }

   /** Список слушателей изменился: игра только что собрала вызов из всех, оставляем включённых. */
   @Inject(method = "update", at = @At("TAIL"))
   private void sleepswitch$update(CallbackInfo ci) { if (Gate.any()) sleepswitch$rebuild(); }

   @Override public void sleepswitch$rebuild() {
      T[] all = handlers;
      this.invoker = invokerFactory.apply(Listeners.enabled(all));
   }
}
