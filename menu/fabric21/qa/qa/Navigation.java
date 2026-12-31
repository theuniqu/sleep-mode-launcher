package qa;

import net.fabricmc.api.ClientModInitializer;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.screen.*;
import net.minecraft.client.gui.screen.world.*;
import net.minecraft.client.gui.widget.ButtonWidget;
import net.minecraft.text.Text;
import java.nio.file.Files;
import java.nio.file.Path;

public final class Navigation implements ClientModInitializer {
    int state=0,frames=0;
    Screen last;
    ButtonWidget button(Screen s,String label){
        for(Object item:s.children())if(item instanceof ButtonWidget b && b.getMessage().getString().equals(label))return b;
        return null;
    }
    void test(MinecraftClient mc){
        Screen s=mc.currentScreen;
        if(last!=s){last=s;frames=0;System.out.println("QA screen "+(s==null?"world":s.getClass().getName()));}
        if(++frames<6||mc.getOverlay()!=null)return;
        if(state==0&&s instanceof TitleScreen){
            if(button(s,"МОИ МИРЫ")!=null && Files.isRegularFile(Path.of("qa-reload.flag"))){
                state=11;
                button(s,"СОЗДАТЬ НОВЫЙ МИР").onPress();
                return;
            }
            if(button(s,"ИГРАТЬ ПО СЕТИ")==null)throw new AssertionError("Missing server button");
            state=1;button(s,"СОЗДАТЬ НОВЫЙ МИР").onPress();
        }else if(state==11 && s instanceof CreateWorldScreen){
            System.out.println("QA create screen with saves passed");state=12;
            mc.setScreen(new TitleScreen());
        }else if(state==12 && s instanceof TitleScreen){
            state=6;button(s,"МОИ МИРЫ").onPress();
        }else if(state==6 && s instanceof SelectWorldScreen && frames>6){
            for(var item:s.children())if(item instanceof WorldListWidget list){
                for(var entry:list.children())if(entry instanceof WorldListWidget.WorldEntry world){
                    state=7;world.play();return;
                }
            }
        }else if(state==7 && s==null&&mc.world!=null&&mc.player!=null&&frames>6){
            System.out.println("QA existing save reloaded");
            state=8;mc.world.disconnect();mc.disconnect();mc.setScreen(new TitleScreen());
        }else if(state==8 && s instanceof TitleScreen){
            state=9;button(s,"ИГРАТЬ ПО СЕТИ").onPress();
        }else if(state==9&&s!=null&&!(s instanceof TitleScreen)){
            System.out.println("QA network button opened "+s.getClass().getName());state=5;
            mc.setScreen(new TitleScreen());
        }else if(state==1&&s instanceof CreateWorldScreen){
            state=2;button(s,Text.translatable("selectWorld.create").getString()).onPress();
        }else if(state==2 && mc.world!=null&&mc.player!=null&&s==null&&frames>8){
            state=3;mc.world.disconnect();mc.disconnect();mc.setScreen(new TitleScreen());
        }else if(state==3&&s instanceof TitleScreen&&frames>14){
            state=4;button(s,"МОИ МИРЫ").onPress();
        }else if(state==4&&s instanceof SelectWorldScreen&&frames>12){
            state=5;System.out.println("QA navigation passed");
            mc.setScreen(new TitleScreen());
        }
    }

    public void onInitializeClient(){
        if(!Files.isRegularFile(Path.of("qa-only.flag")))return;
        Thread monitor=new Thread(()->{
            try{
                for(int i=0;i<320&&state!=5&&state!=10;i++){
                    Thread.sleep(500);
                    MinecraftClient mc=MinecraftClient.getInstance();
                    if(mc!=null)mc.execute(()->{
                        try{test(mc);}catch(Throwable e){state=10;System.out.println("QA error "+e);}
                    });
                }
            }catch(InterruptedException ex){Thread.currentThread().interrupt();}
        });
        monitor.setDaemon(true);monitor.start();
    }
}
