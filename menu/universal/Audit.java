import java.util.zip.*;
import java.util.*;
import sleep.ui.Menus;
public class Audit {
 public static void main(String[] args)throws Exception{
    System.setProperty("nightfall.audit","true");
    int count=0,total=0;
    for(String line:java.nio.file.Files.readAllLines(java.nio.file.Paths.get(args[0]))){
        String[] parts=line.split(" ");
        total++;
        try(ZipFile jar=new ZipFile(parts[1])){
            Menus menu=new Menus(parts[0]);
            boolean ok=true;
            for(int i=2;i<parts.length;i++){
                String name=parts[i];byte[] b=jar.getInputStream(jar.getEntry(name+".class")).readAllBytes();
                try{if(menu.transform(null,name,null,null,b)==null)throw new IllegalStateException("miss");}
                catch(Exception e){ok=false;System.err.println("FAIL "+parts[0]+" "+e.getMessage());}
            }
            if(ok)count++;
        }
    }
    System.out.println("PASS "+count+" / "+total);
    if(count!=total)System.exit(1);
 }
}