package sleep.ui;

import java.lang.instrument.*;
import java.security.ProtectionDomain;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
import org.objectweb.asm.tree.analysis.*;
import static org.objectweb.asm.Opcodes.*;

/** Recognize native client widgets by their translation keys in the active set of mappings.
 * Duplicate only the registration of the single-player button; keep its restrictions and callback. */
public final class Menus implements ClassFileTransformer {
    private static final String HOOK="sleep/view/Controls";
    private final String version;
    private final boolean anonymous;
    private final Set<String> inner=Collections.synchronizedSet(new HashSet<String>());
    public Menus(String version){
        this.version=version;
        anonymous=version.equals("1.13")||version.startsWith("1.13.");
    }
    private static MethodInsnNode hook(String name,String desc){
        return new MethodInsnNode(INVOKESTATIC,HOOK,name,desc,false);
    }
    private static boolean contains(MethodNode m,String key){
        for(AbstractInsnNode x:m.instructions)if(x instanceof LdcInsnNode&&key.equals(((LdcInsnNode)x).cst))return true;
        return false;
    }
    private static MethodNode find(ClassNode c,String key){
        for(MethodNode m:c.methods)if(contains(m,key))return m;
        return null;
    }
    private static LdcInsnNode label(MethodNode m,String key){
        for(AbstractInsnNode x:m.instructions)if(x instanceof LdcInsnNode&&key.equals(((LdcInsnNode)x).cst))return (LdcInsnNode)x;
        throw new IllegalStateException(key);
    }
    public byte[] transform(ClassLoader loader,String id,Class<?> redefined,ProtectionDomain domain,byte[] data){
        boolean child=inner.contains(id);
        if(!child){
            String pool=new String(data,StandardCharsets.ISO_8859_1);
            if(!pool.contains("menu.singleplayer")&&!pool.contains("selectWorld.create"))return null;
        }
        try {
            ClassNode c=new ClassNode();
            new ClassReader(data).accept(c,0);
            String what;
            if(child){
                MethodNode press=null;
                for(MethodNode m:c.methods)if(m.desc.equals("(DD)V")){press=m;break;}
                if(press==null)return null;
                before(press,0);what="mouse";
            }else if(find(c,"menu.singleplayer")!=null&&find(c,"menu.multiplayer")!=null){
                title(c);what="title";
            }else if(find(c,"selectWorld.create")!=null&&find(c,"selectWorld.title")!=null){
                worlds(c);what="worlds";
            }else return null;
            ClassWriter w=new ClassWriter(ClassWriter.COMPUTE_MAXS);
            c.accept(w);
            byte[] updated=w.toByteArray();
            if(Boolean.getBoolean("nightfall.audit")){
                for(MethodNode method:c.methods){
                    if(method.instructions.size()==0)continue;
                    method.maxStack+=8;
                    new Analyzer<BasicValue>(new BasicVerifier()).analyze(c.name,method);
                }
            }
            System.out.println("[Nightfall] "+version+" "+what+" "+id);
            return updated;
        }catch(Exception e){throw new IllegalStateException(id+" "+e,e);}
    }
    // A native registration starts and ends with an empty operand stack. Never duplicate a branch.
    static final class Slot {
        final LdcInsnNode text;
        final AbstractInsnNode start,end;
        MethodInsnNode widget;
        InvokeDynamicInsnNode action;
        Slot(ClassNode owner,MethodNode m,String key)throws Exception{
            text=label(m,key);
            Frame<BasicValue>[] frames=new Analyzer<BasicValue>(new BasicInterpreter()).analyze(owner.name,m);
            int k=m.instructions.indexOf(text),a=k,b=k+1;
            while(a>0&&frames[a]!=null&&frames[a].getStackSize()>0)a--;
            while(b<frames.length&&frames[b]!=null&&frames[b].getStackSize()>0)b++;
            if(frames[a]==null||b==frames.length||frames[b]==null)throw new IllegalStateException("unknown registration "+key);
            start=m.instructions.get(a);end=m.instructions.get(b-1);
            for(AbstractInsnNode n=text;n!=end.getNext();n=n.getNext()){
                if(n instanceof InvokeDynamicInsnNode){
                    InvokeDynamicInsnNode d=(InvokeDynamicInsnNode)n;
                    if(action==null&&d.bsm.getOwner().equals("java/lang/invoke/LambdaMetafactory"))action=d;
                }
                if(n instanceof MethodInsnNode){
                    MethodInsnNode call=(MethodInsnNode)n;
                    if(call.name.equals("<init>")&&call.desc.contains("III"))widget=call;
                    if(call.desc.startsWith("()L")&&action!=null&&widget==null)widget=call;
                }
            }
            if(widget==null)throw new IllegalStateException("no widget "+key);
        }
    }
    private static InsnList remember(int role){
        InsnList r=new InsnList();
        r.add(new InsnNode(DUP));r.add(new InsnNode(ICONST_0+role));
        r.add(hook("bind","(Ljava/lang/Object;I)V"));return r;
    }
    private static void before(MethodNode m,int index){
        InsnList enter=new InsnList();
        enter.add(new VarInsnNode(ALOAD,index));
        enter.add(hook("choose","(Ljava/lang/Object;)V"));
        m.instructions.insert(enter);
    }
    private static MethodNode legacyHandler(ClassNode c,Slot s){
        String desc="(L"+s.widget.owner+";)V";
        for(MethodNode m:c.methods)if(m.desc.equals(desc)&&(m.access&ACC_STATIC)==0&&!m.name.equals("<init>"))return m;
        throw new IllegalStateException("no handler for "+desc);
    }
    private void title(ClassNode c)throws Exception{
        MethodNode m=find(c,"menu.singleplayer"),net=find(c,"menu.multiplayer");
        Slot single=new Slot(c,m,"menu.singleplayer"),online=new Slot(c,net,"menu.multiplayer");
        InsnList create=new InsnList();
        for(AbstractInsnNode n=single.start;n!=single.end.getNext();n=n.getNext()){
            if(n.getOpcode()<0)continue;
            if(n instanceof JumpInsnNode||n instanceof TableSwitchInsnNode||n instanceof LookupSwitchInsnNode||n.getOpcode()>=IRETURN&&n.getOpcode()<=RETURN)
                throw new IllegalStateException("unsupported single-player branch");
            create.add(n==single.text?new LdcInsnNode("СОЗДАТЬ НОВЫЙ МИР"):n.clone(new HashMap<LabelNode,LabelNode>()));
            if(n==single.widget)create.add(remember(0));
        }
        if(single.action!=null){
            Handle h=(Handle)single.action.bsmArgs[1];
            MethodNode callback=null;
            for(MethodNode method:c.methods)if(method.name.equals(h.getName())&&method.desc.equals(h.getDesc()))callback=method;
            if(callback==null||!h.getOwner().equals(c.name))throw new IllegalStateException("unknown onPress");
            int slot=(callback.access&ACC_STATIC)==0?1:0;
            Type[] args=Type.getArgumentTypes(callback.desc);
            if(args.length==0)throw new IllegalStateException("missing callback argument");
            for(int i=0;i<args.length-1;i++)slot+=args[i].getSize();
            before(callback,slot);
        }else if(anonymous)inner.add(single.widget.owner);
        else before(legacyHandler(c,single),1);
        m.instructions.insertBefore(single.start,create);
        single.text.cst="МОИ МИРЫ";
        online.text.cst="ИГРАТЬ ПО СЕТИ";
        m.instructions.insert(single.widget,remember(1));
        net.instructions.insert(online.widget,remember(2));
        MethodNode init=find(c,"menu.options");
        if(init!=null&&(init.access&ACC_STATIC)==0){
            InsnList open=new InsnList();
            open.add(new VarInsnNode(ALOAD,0));open.add(hook("open","(Ljava/lang/Object;)V"));
            init.instructions.insert(open);
            for(AbstractInsnNode n:init.instructions.toArray())if(n.getOpcode()==RETURN){
                InsnList r=new InsnList();
                r.add(hook("layout","()V"));
                init.instructions.insertBefore(n,r);
            }
        }
    }
    private void worlds(ClassNode c)throws Exception{
        MethodNode m=find(c,"selectWorld.create");
        Slot s=new Slot(c,m,"selectWorld.create");
        String method="";
        if(s.action!=null){
            InsnList capture=new InsnList();
            capture.add(new InsnNode(DUP));capture.add(hook("action","(Ljava/lang/Object;)V"));
            m.instructions.insert(s.action,capture);
            method=s.action.name;
        }else if(!anonymous)method=legacyHandler(c,s).name;
        InsnList r=new InsnList();
        r.add(new InsnNode(DUP));r.add(new LdcInsnNode(method));
        r.add(hook("target","(Ljava/lang/Object;Ljava/lang/String;)V"));
        m.instructions.insert(s.widget,r);
        int found=0;
        for(MethodNode draw:c.methods){
            if((draw.access&(ACC_ABSTRACT|ACC_STATIC|ACC_PRIVATE))!=0)continue;
            if(!(draw.desc.equals("(IIF)V")||draw.desc.endsWith(";IIF)V")||draw.desc.endsWith("/GuiGraphicsExtractor;)V")))continue;
            InsnList screen=new InsnList();
            screen.add(new VarInsnNode(ALOAD,0));screen.add(hook("picker","(Ljava/lang/Object;)V"));
            draw.instructions.insert(screen);
            for(AbstractInsnNode n:draw.instructions.toArray())if(n.getOpcode()==RETURN){
                InsnList fire=new InsnList();
                fire.add(hook("dispatch","()V"));
                draw.instructions.insertBefore(n,fire);
                found++;
            }
        }
        if(found==0){
            MethodNode init=find(c,"selectWorld.search");
            if(init==null||!init.desc.equals("()V"))throw new IllegalStateException("no world picker init");
            InsnList open=new InsnList();
            open.add(new VarInsnNode(ALOAD,0));open.add(hook("open","(Ljava/lang/Object;)V"));
            init.instructions.insert(open);
            for(AbstractInsnNode n:init.instructions.toArray())if(n.getOpcode()==RETURN){
                InsnList fire=new InsnList();
                fire.add(hook("dispatch","()V"));
                init.instructions.insertBefore(n,fire);
            }
        }
    }
}
