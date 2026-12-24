package net.sleepmode.swtest;
/** «Код игры»: каждый метод перехвачен своим способом. Без мода результат всегда «чистый». */
public class Victim {
   public String made = "нет";
   public Victim() {}
   public String inject() { return "чисто"; }
   public int arg() { return id(1); }
   public String args() { return pair("a", 2L); }
   public int local() { int x = 1; x = id(x); return x; }
   public int constant() { return 7; }
   public double expr() { return dbl(1.5, 2); }
   public long ret() { return 5L; }
   public String cond() { StringBuilder b = new StringBuilder(); put(b); return b.toString(); }
   public double wrapOp() { return dbl(2, 3); }
   public String wrapVoid() { StringBuilder b = new StringBuilder(); put(b); return b.toString(); }
   public boolean wrapMethod(int a, long b, String c) { return a + b == c.length(); }
   static int id(int x) { return x; }
   static double dbl(double a, int b) { return a * b; }
   static String pair(String a, long b) { return a + b; }
   static void put(StringBuilder b) { b.append("чисто"); }
   public String all() { return String.join(" ", inject(), "" + arg(), args(), "" + local(), "" + constant(), "" + expr(), "" + ret(), "[" + cond() + "]", "" + wrapOp(), wrapVoid(), "" + wrapMethod(1, 2, "abc")); }
}
