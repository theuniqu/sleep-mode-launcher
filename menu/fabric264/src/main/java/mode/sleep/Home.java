package mode.sleep;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.GuiPipeline;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(TitleScreen.class)
abstract class Home extends Screen {
    protected Home(Component title){super(title);}
    @Unique private int sleep$left,sleep$top,sleep$width;
    @Unique private boolean sleep$ready;
    @Unique private static final Identifier sleep$scene=Identifier.withDefaultNamespace("textures/gui/title/background/panorama_overlay.png");
    @Unique private static final Identifier sleep$logo=Identifier.withDefaultNamespace("textures/gui/title/minecraft.png");

    @Unique private boolean sleep$hasWorlds(){
        Path root=minecraft.getLevelSource().getBaseDir();
        if(!Files.isDirectory(root))return false;
        try(var folders=Files.list(root)){
            return folders.anyMatch(f->Files.isRegularFile(f.resolve("level.dat"))||
                Files.isRegularFile(f.resolve("level.dat_old")));
        }catch(java.io.IOException|java.io.UncheckedIOException|SecurityException ex){
            return true;
        }
    }

    @Unique private static AbstractWidget sleep$find(ArrayList<AbstractWidget> buttons,String key){
        String original=Component.translatable(key).getString();
        for(AbstractWidget b:buttons)if(b.getMessage().getString().equals(original))return b;
        return null;
    }

    @Inject(method="init",at=@At("TAIL"))
    private void sleep$layout(CallbackInfo ci){
        sleep$ready=false;
        ArrayList<AbstractWidget> buttons=new ArrayList<>(),tools=new ArrayList<>();
        for(Object item:children()){
            if(!(item instanceof AbstractWidget b)||!b.isVisible())continue;
            if(b.getHeight()<16||b.getHeight()>24||b.getY()>=height-16)continue;
            if(b.getWidth()>=80)buttons.add(b);
            else if(b.getWidth()<=24&&b.getY()>height/2)tools.add(b);
        }
        if(buttons.size()<3||buttons.size()>8)return;
        buttons.sort(Comparator.comparingInt(AbstractWidget::getY).thenComparingInt(AbstractWidget::getX));
        AbstractWidget worlds=sleep$find(buttons,"menu.singleplayer");
        AbstractWidget online=sleep$find(buttons,"menu.multiplayer");
        AbstractWidget realms=sleep$find(buttons,"menu.online");
        if(worlds!=null&&online!=null){
            boolean saved=sleep$hasWorlds();
            int rows=buttons.size()-(saved?0:1)+(realms==null?1:0);
            if(height<89+rows*21)return;
            buttons.remove(worlds);
            buttons.remove(online);
            if(realms!=null){
                buttons.remove(realms);
                realms.setMessage(Component.literal("Realms"));
                realms.setWidth(55);
                realms.setX(width-71-tools.size()*24);realms.setY(height-39);
            }
            if(saved){
                worlds.setMessage(Component.literal("МОИ МИРЫ"));
                buttons.add(0,worlds);
            }else removeWidget(worlds);
            online.setMessage(Component.literal("ИГРАТЬ ПО СЕТИ"));
            buttons.add(0,online);
            AbstractWidget create=addRenderableWidget(net.minecraft.client.gui.components.Button.builder(Component.literal("СОЗДАТЬ НОВЫЙ МИР"),
                button->net.minecraft.client.gui.screens.worldselection.CreateWorldScreen.openFresh(minecraft,()->minecraft.gui.setScreen(this))).build());
            buttons.add(0,create);
        }
        sleep$left=Math.max(14,width/14);
        sleep$width=Math.min(182,Math.max(125,width/3));
        int gap=Math.min(26,(height-89)/buttons.size());
        if(gap<21)return;
        sleep$top=(height-buttons.size()*gap)/2+18;
        int y=sleep$top;
        for(AbstractWidget b:buttons){
            b.setWidth(sleep$width);
            b.setX(sleep$left);b.setY(y);
            y+=gap;
        }
        int x=width-12-tools.size()*24;
        for(AbstractWidget b:tools){b.setX(x);b.setY(height-39);x+=24;}
        sleep$ready=true;
    }

    @Unique private static void sleep$texture(GuiGraphicsExtractor g,Identifier texture,int x,int y,int w,int h){
        g.blit(GuiPipeline.TEXTURED,texture,x,y,0f,0f,w,h,w,h);
    }
    @Inject(method="extractRenderState",at=@At("HEAD"),cancellable=true)
    private void sleep$paint(GuiGraphicsExtractor g,CallbackInfo ci){
        if(!sleep$ready)return;
        ci.cancel();
        int w=Math.max(width,height*2),h=w/2;
        sleep$texture(g,sleep$scene,(width-w)/2,(height-h)/2,w,h);
        for(int i=0;i<60;i++){
            int a=(int)(202*Math.pow(1-i/60.0,1.3));
            g.fill(width*i/100,0,width*(i+1)/100,height,(a<<24)|0x050b1b);
        }
        g.fillGradient(0,height-52,width,height,0x00070f21,0xaa050a1c);
        double t=(System.nanoTime()%3600000000000L)*1e-9;
        for(int i=0;i<Math.min(190,width/3);i++){
            int size=i%12==0?2:1;
            int x=(int)((i*997L+t*3+Math.sin(t*.75+i)*5+width)%width);
            int y=(int)((i*277L+t*(5+i%13))%height);
            int opacity=(int)((.7+.3*Math.sin(i+t))*((i%5)*30+80));
            g.fill(x,y,x+size,y+size,(opacity<<24)|0xe3f6ff);
        }
        sleep$texture(g,sleep$logo,sleep$left-sleep$width/12,sleep$top-42,sleep$width*7/6,sleep$width*7/24);
        if(sleep$top>78){
        String player=minecraft.getUser().getName();
        String time=java.time.LocalTime.now().toString().substring(0,5);
        int right=width-13;
        int label=Math.min(width/3, font.width(player)+33);
        g.fill(15,12,label+12,32,0xad091028);
        g.fill(12,15,15,29,0xad091028);
        g.fill(label+12,15,label+15,29,0xad091028);
        g.fill(20,20,24,24,0xff87f6dd);
        g.text(font,player,30,18,0xfff1f8ff,false);
        g.fill(right-46,12,right-3,32,0xad091028);
        g.fill(right-49,15,right-46,29,0xad091028);
        g.fill(right-3,15,right,29,0xad091028);
        g.text(font,time,right-38,18,0xffd0e3ff,false);
        }
        g.text(font,"SLEEP MODE   /   "+net.fabricmc.loader.api.FabricLoader.getInstance().getModContainer("minecraft").get().getMetadata().getVersion().getFriendlyString(),12,height-13,0xffd0e3ff,false);
        super.extractRenderState(g);
    }
}
