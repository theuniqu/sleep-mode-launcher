package sleep.nightfall;

import java.lang.instrument.*;
import java.net.*;
import java.io.File;
import java.security.ProtectionDomain;

/** Java 8+ client UI adapter. Isolate the bytecode library from Forge and Fabric. */
public final class Agent implements ClassFileTransformer {
    private final ClassFileTransformer menus;
    private Agent(ClassFileTransformer menus){this.menus=menus;}
    public static void premain(String version,Instrumentation instrumentation) {
        try {
            File dir=new File(Agent.class.getProtectionDomain().getCodeSource().getLocation().toURI()).getParentFile();
            URL url=new File(dir,"nightfall-classes.jar").toURI().toURL();
            ClassLoader loader=new URLClassLoader(new URL[]{url},ClassLoader.getSystemClassLoader().getParent());
            ClassFileTransformer worker=(ClassFileTransformer)Class.forName("sleep.ui.Menus",true,loader)
                .getConstructor(String.class).newInstance(version);
            Class.forName("sleep.view.Controls",true,null);
            instrumentation.addTransformer(new Agent(worker));
        }catch(Throwable failure){System.err.println("[Nightfall] UI adapter unavailable: "+failure);}
    }
    public byte[] transform(ClassLoader loader,String id,Class<?> redefined,ProtectionDomain domain,byte[] data){
        if(id==null||loader==null||data==null||id.contains("$$Lambda"))return null;
        if(id.indexOf('/')>=0&&!id.startsWith("net/minecraft/client/gui/")&&!id.startsWith("net/minecraft/class_442")
            &&!id.startsWith("net/minecraft/class_528")&&!id.startsWith("net/minecraft/src/"))return null;
        try{return menus.transform(loader,id,redefined,domain,data);}
        catch(Throwable failure){System.err.println("[Nightfall] Retaining original "+id+": "+failure);return null;}
    }
}
