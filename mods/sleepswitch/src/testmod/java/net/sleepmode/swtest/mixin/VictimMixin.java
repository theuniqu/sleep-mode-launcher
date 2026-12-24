package net.sleepmode.swtest.mixin;

import com.llamalad7.mixinextras.injector.*;
import com.llamalad7.mixinextras.injector.v2.WrapWithCondition;
import com.llamalad7.mixinextras.injector.wrapmethod.WrapMethod;
import com.llamalad7.mixinextras.injector.wrapoperation.*;
import com.llamalad7.mixinextras.sugar.Local;
import net.sleepmode.swtest.Victim;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.*;
import org.spongepowered.asm.mixin.injection.invoke.arg.Args;

@Mixin(value = Victim.class, remap = false)
public class VictimMixin {
   private static final String V = "Lnet/sleepmode/swtest/Victim;";
   @Inject(method = "<init>", at = @At("TAIL")) private void made(CallbackInfo ci) { ((Victim) (Object) this).made = "да"; }
   @Inject(method = "inject", at = @At("HEAD"), cancellable = true) private void a(CallbackInfoReturnable<String> c) { c.setReturnValue("МОД"); }
   @ModifyArg(method = "arg", at = @At(value = "INVOKE", target = V + "id(I)I")) private int b(int x) { return 100; }
   @ModifyArgs(method = "args", at = @At(value = "INVOKE", target = V + "pair(Ljava/lang/String;J)Ljava/lang/String;")) private void c(Args a) { a.set(0, "МОД"); }
   @ModifyVariable(method = "local", at = @At(value = "STORE"), ordinal = 0) private int d(int x) { return 100; }
   @ModifyConstant(method = "constant", constant = @Constant(intValue = 7)) private int e(int x) { return 100; }
   @ModifyExpressionValue(method = "expr", at = @At(value = "INVOKE", target = V + "dbl(DI)D")) private double f(double x) { return 100; }
   @ModifyReturnValue(method = "ret", at = @At("RETURN")) private long g(long x) { return 100; }
   @WrapWithCondition(method = "cond", at = @At(value = "INVOKE", target = V + "put(Ljava/lang/StringBuilder;)V")) private boolean h(StringBuilder b) { return false; }
   @WrapOperation(method = "wrapOp", at = @At(value = "INVOKE", target = V + "dbl(DI)D")) private double i(double a, int b, Operation<Double> o) { return 100; }
   @WrapOperation(method = "wrapVoid", at = @At(value = "INVOKE", target = V + "put(Ljava/lang/StringBuilder;)V")) private void j(StringBuilder b, Operation<Void> o, @Local StringBuilder same) { same.append("МОД"); }
   @WrapMethod(method = "wrapMethod") private boolean k(int a, long b, String c, Operation<Boolean> o) { return false; }
}
