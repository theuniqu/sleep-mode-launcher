package sleep.view;

import java.lang.ref.WeakReference;
import java.lang.reflect.*;
import java.util.*;

/** Loaded from the Java boot class path. No dependency on Minecraft, Fabric, Forge or their mappings. */
public final class Controls {
    private static WeakReference<Object> create, worlds, network;
    private static WeakReference<Object> target, action;
    private static boolean requested;
    private static String method;
    private static Object get(WeakReference<Object> ref){return ref==null?null:ref.get();}
    private static void warn(Throwable error){
        System.err.println("[Nightfall] Native world list available: "+error);
    }
    private static class Box {
        final Object widget;
        final Field width,x,y;
        final int left,top,w;
        Box(Object obj,Field[] fields)throws Exception{
            widget=obj;width=fields[0];x=fields[2];y=fields[3];
            w=width.getInt(obj);left=x.getInt(obj);top=y.getInt(obj);
        }
        void move(int left,int top,int width)throws Exception{
            x.setInt(widget,left);y.setInt(widget,top);this.width.setInt(widget,width);
        }
    }
    private static Box box(Object obj)throws Exception{
        if(obj==null)return null;
        for(Class<?> c=obj.getClass();c!=null&&c!=Object.class;c=c.getSuperclass()){
            Field[] ints=new Field[4];int i=0;
            for(Field f:c.getDeclaredFields())if(f.getType()==int.class&&!Modifier.isStatic(f.getModifiers())){
                ints[i++]=f;if(i==4)break;
            }
            if(i<4)continue;
            for(Field f:ints)f.setAccessible(true);
            if(ints[1].getInt(obj)==20&&ints[0].getInt(obj)>=16)return new Box(obj,ints);
        }
        return null;
    }
    public static void bind(Object widget,int role){
        try {
            if(role==0){
                create=new WeakReference<>(widget);worlds=network=target=action=null;requested=false;
                Box b=box(widget);
                if(b==null)throw new IllegalStateException("unknown button bounds "+widget.getClass().getName());
                b.move(b.left,Math.max(3,b.top-24),b.w);
            }else if(role==1)worlds=new WeakReference<>(widget);
            else{
                network=new WeakReference<>(widget);
                Box saved=box(get(worlds)),online=box(widget);
                if(saved==null||online==null)return;
                saved.move(online.left,online.top,online.w);
                online.move(saved.left,saved.top,saved.w);
                System.out.println("[Nightfall] Create / online / worlds ready");
            }
        }catch(Throwable failure){warn(failure);}
    }
    // Move native controls together only when a standard screen has finished registering all rows.
    private static WeakReference<Object> owner;
    public static void open(Object screen){owner=new WeakReference<>(screen);}
    public static void picker(Object screen){if(requested)open(screen);}
    public static void layout(){
        Object screen=get(owner);
        if(screen==null)return;
        try {
            Object a=get(create),b=get(network),c=get(worlds);
            if(a==null||b==null||c==null)return;
            Set<Object> seen=Collections.newSetFromMap(new IdentityHashMap<Object,Boolean>());
            List<Box> extras=new ArrayList<>(),tools=new ArrayList<>();
            Box first=box(a);
            if(first==null)return;
            int width=first.left*2+first.w,height=0;
            for(Class<?> cl=screen.getClass().getSuperclass();cl!=null&&cl!=Object.class;cl=cl.getSuperclass()){
                boolean next=false;
                for(Field f:cl.getDeclaredFields()){
                    if(Modifier.isStatic(f.getModifiers()))continue;
                    if(f.getType()==int.class){
                        f.setAccessible(true);
                        int v=f.getInt(screen);
                        if(next&&v>=200&&v<8192)height=v;
                        next=Math.abs(width-v)<=1;
                    }
                    if(!List.class.isAssignableFrom(f.getType()))continue;
                    f.setAccessible(true);
                    List<?> entries=(List<?>)f.get(screen);
                    if(entries==null)continue;
                    for(Object item:entries){
                        if(item==null||!seen.add(item)||item==a||item==b||item==c)continue;
                        Box other=box(item);
                        if(other==null||other.top<first.top-12)continue;
                        if(other.w>=70&&other.w<=220)extras.add(other);
                        else if(other.w<=24)tools.add(other);
                    }
                }
            }
            if(!seen.contains(a)||!seen.contains(b)||!seen.contains(c)||extras.size()<2||extras.size()>6||width<365||height<225)return;
            Collections.sort(extras,(l,r)->l.top==r.top?Integer.compare(l.left,r.left):Integer.compare(l.top,r.top));
            int gap=Math.min(25,(height-103)/(extras.size()+3));
            if(gap<21)return;
            int left=Math.max(16,width/14),w=Math.min(182,Math.max(141,width/3));
            int top=Math.max(78,(height-(3+extras.size())*gap)/2+18);
            if(top+(3+extras.size())*gap>height-14)return;
            first.move(left,top,w);
            box(b).move(left,top+gap,w);
            box(c).move(left,top+2*gap,w);
            int y=top+gap*3;
            for(Box other:extras){other.move(left,y,w);y+=gap;}
            int x=width-12-tools.size()*24;
            for(Box tool:tools){tool.move(x,height-39,tool.w);x+=24;}
        }catch(Throwable failure){warn(failure);}
    }
    public static void choose(Object sender){
        requested=sender!=null&&sender==get(create);
        action=target=null;
        if(requested)System.out.println("[Nightfall] New world requested");
    }
    public static void action(Object callback){
        if(requested)action=new WeakReference<>(callback);
    }
    public static void target(Object widget,String name){
        if(requested){target=new WeakReference<>(widget);method=name;}
    }
    private static boolean call(Class<?> owner,Object receiver,Object button)throws Exception{
        for(Method m:owner.getDeclaredMethods()){
            Class<?>[] types=m.getParameterTypes();
            if(m.getName().equals(method)&&types.length==1&&types[0].isInstance(button)&&m.getReturnType()==void.class){
                m.setAccessible(true);m.invoke(receiver,button);return true;
            }
        }
        return false;
    }
    public static void dispatch(){
        Object screen=get(owner);
        if(!requested)return;
        Object button=get(target),callback=get(action);
        if(button==null)return;
        requested=false;target=action=null;
        try{
            if(callback!=null){
                for(Class<?> iface:callback.getClass().getInterfaces())if(call(iface,callback,button))return;
            }else if(method.isEmpty()){
                for(Method m:button.getClass().getDeclaredMethods()){
                    if(Arrays.equals(m.getParameterTypes(),new Class<?>[]{double.class,double.class})){
                        m.setAccessible(true);m.invoke(button,0.0,0.0);return;
                    }
                }
            }else if(call(screen.getClass(),screen,button))return;
            throw new IllegalStateException("no create action");
        }catch(Throwable failure){warn(failure);}
    }
}
