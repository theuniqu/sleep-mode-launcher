"""Build the client-only Java adapter with a JDK and the launcher's installed ASM libraries."""
import sys, subprocess, zipfile, tempfile, os
from pathlib import Path
src=Path(__file__).resolve().parent
libraries=Path(sys.argv[1])/'org/ow2/asm'
asm=[libraries/art/'9.10.1'/(art+'-9.10.1.jar') for art in ('asm','asm-tree','asm-analysis')]
javac=Path(sys.argv[2])/'bin/javac.exe'
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run([javac,'-encoding','UTF-8','-proc:none','--release','8','-cp',os.pathsep.join(map(str,asm)),'-d',tmp,*[src/(s+'.java') for s in ('Menus','Agent','Controls')]],check=True)
    for name,pkg in [('agent','nightfall'),('runtime','view'),('classes','ui')]:
        with zipfile.ZipFile(src/('nightfall-'+name+'.jar'),'w',zipfile.ZIP_DEFLATED) as z:
            if name=='agent':
                z.writestr('META-INF/MANIFEST.MF','Manifest-Version: 1.0\r\nPremain-Class: sleep.nightfall.Agent\r\nBoot-Class-Path: nightfall-runtime.jar\r\n\r\n')
            if name=='classes':
                z.write(src/'ASM-LICENSE.txt','META-INF/ASM-LICENSE.txt')
                for f in asm:
                    with zipfile.ZipFile(f) as lib:
                        for path in lib.namelist():
                            if path.startswith('org/') and path.endswith('.class'):z.writestr(path,lib.read(path))
            for f in (Path(tmp)/'sleep'/pkg).glob('*.class'):z.write(f,f.relative_to(tmp))
