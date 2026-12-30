import java.awt.*;
import java.awt.geom.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.zip.*;
import javax.imageio.ImageIO;
import static java.lang.Math.*;

public class Assets {
    static BufferedImage blank(int w,int h) {return new BufferedImage(w,h,BufferedImage.TYPE_INT_ARGB);}
    static Graphics2D graphics(BufferedImage b) {
        Graphics2D g=b.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING,RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        return g;
    }
    static void put(ZipOutputStream out,String key,BufferedImage b)throws IOException{
        out.putNextEntry(new ZipEntry(key+".png"));ImageIO.write(b,"png",out);out.closeEntry();
    }
    static BufferedImage logo(){
        BufferedImage b=blank(1024,256);
        Graphics2D g=graphics(b);
        Font font=new Font("Segoe UI",Font.BOLD,118);
        g.setFont(font);
        int start=(1024-160-g.getFontMetrics().stringWidth("Sleep Mode"))/2;
        g.translate(start,14);
        Area moon=new Area(new Ellipse2D.Double(0,7,130,130));
        moon.subtract(new Area(new Ellipse2D.Double(46,-17,116,116)));
        Path2D star=new Path2D.Double();
        for(int i=0;i<8;i++){
            double r=i%2==0?32:10,t=i*PI/4;
            if(i==0)star.moveTo(105+r,40);else star.lineTo(105+r*cos(t),40+r*sin(t));
        }
        star.closePath();
        for(int pass=0;pass<2;pass++){
            if(pass==0)g.translate(0,5);
            else g.translate(0,-5);
            g.setColor(pass==0?new Color(0x94080e25,true):new Color(0xe4faff));
            g.fill(moon);g.drawString("Sleep",160,113);
            if(pass==1)g.setColor(new Color(0x95f6e5));
            g.fill(star);g.drawString(" Mode",160+g.getFontMetrics().stringWidth("Sleep"),113);
        }
        g.dispose();return b;
    }
    static BufferedImage button(int variant){
        BufferedImage b=blank(200,20);
        Graphics2D g=graphics(b);g.scale(.25,.25);
        g.setColor(new Color(new int[]{0xdb0d152b,0xed4e49ad,0xb0172037}[variant],true));
        g.fillRoundRect(2,2,796,76,58,58);
        g.setStroke(new BasicStroke(3));
        g.setPaint(new GradientPaint(0,0,new Color(variant==1?0xffaefff3:0x7299bfe5,true),0,80,new Color(0x202c89b2,true)));
        g.drawRoundRect(2,2,796,76,58,58);
        g.dispose();return b;
    }
    // Project the original sky panorama onto the six faces used by older clients.
    static BufferedImage face(BufferedImage sky,int i) {
        int n=512;
        BufferedImage b=new BufferedImage(n,n,BufferedImage.TYPE_INT_RGB);
        for(int y=0;y<n;y++)for(int x=0;x<n;x++){
            double u=(x+.5)*2/n-1,v=(y+.5)*2/n-1;
            double X=switch(i){case 1->1;case 2->-u;case 3->-1;default->u;};
            double Z=switch(i){case 1->-u;case 2->-1;case 3->u;case 4->v;case 5->-v;default->1;};
            double Y=i==4?-1:i==5?1:v;
            double s=(.57+atan2(X,Z)/(2*PI))%1,t=.5+atan2(Y,hypot(X,Z))/PI;
            b.setRGB(x,y,sky.getRGB((int)(s*sky.getWidth()),(int)(t*sky.getHeight())));
        }
        return b;
    }
    public static void main(String[] args)throws Exception{
        BufferedImage sky=ImageIO.read(new File("winter.png")),brand=logo();
        try(ZipOutputStream out=new ZipOutputStream(new FileOutputStream("textures.zip"))){
            put(out,"logo",brand);
            BufferedImage old=blank(1024,1024);
            Graphics2D g=graphics(old);
            g.drawImage(brand,0,0,620,176,0,0,620,176,null);
            g.drawImage(brand,0,180,400,356,620,0,1020,176,null);
            g.dispose();put(out,"legacy",old);
            put(out,"empty",blank(128,16));
            String[] ids={"button","button_highlighted","button_disabled"};
            for(int i=0;i<3;i++)put(out,ids[i],button(i));
            for(int i=0;i<6;i++)put(out,"panorama_"+i,face(sky,i));
        }
    }
}
