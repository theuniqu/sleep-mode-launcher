package mode.sleep;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.LoadingOverlay;
import java.util.function.IntSupplier;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(LoadingOverlay.class)
abstract class Loading {
    @Shadow private float currentProgress;
    @Redirect(method="extractRenderState",at=@At(value="INVOKE",target="Ljava/util/function/IntSupplier;getAsInt()I"),require=0)
    private int sleep$background(IntSupplier source){return 0xff0c1229;}

    @Inject(method="extractProgressBar",at=@At("HEAD"),cancellable=true)
    private void sleep$progress(GuiGraphicsExtractor g,int left,int top,int right,int bottom,float alpha,CallbackInfo ci){
        ci.cancel();
        int len=(int)((right-left)*Math.min(1,currentProgress));
        int a=(int)(255*alpha)<<24;
        g.fill(left,top,right,top+3,a|0x293456);
        g.fill(left,top,left+len,top+3,a|0x87f6dd);
        int[] bits={0x74717,0x44447,0x74647,0x74647,0x75744,0,0x9ff99,0x69996,0xe999e,0x74647};
        for(int i=0;i<bits.length;i++)for(int y=0;y<5;y++)for(int x=0;x<4;x++)
            if((bits[i]&(1<<((4-y)*4+3-x)))!=0){
                int u=(left+right)/2-29+i*6+x,v=top+12+y;
                g.fill(u,v,u+1,v+1,a|(i<5?0xeff6ff:0x87f6dd));
            }
    }
}
