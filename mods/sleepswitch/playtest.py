"""Проверка в живой игре: берёт Minecraft 1.21.1 и Fabric из папки лаунчера, играет в отдельной папке run/.
python playtest.py мод1.jar мод2.jar ...   (в списке нужны fabric-api и sleepfx)"""
import json, os, pathlib, shutil, subprocess, sys, glob
here = pathlib.Path(__file__).parent; run = here / 'run'
game = pathlib.Path(os.environ['APPDATA']) / 'Sleep Mode Launcher/game'
fab = sorted(p.name for p in (game / 'versions').glob('fabric-loader-*-1.21.1'))[-1]
shutil.rmtree(run, ignore_errors=True); (run / 'mods').mkdir(parents=True)
jars = [p for p in glob.glob(str(here / 'build/libs/*.jar')) if 'sources' not in p]
for j in jars + sys.argv[1:]: shutil.copy(j, run / 'mods')
(run / 'options.txt').write_text('pauseOnLostFocus:false\nonboardAccessibility:false\nskipMultiplayerWarning:true\nlang:ru_ru\nsoundCategory_master:0.0\ntutorialStep:none\nrenderDistance:4\n')
load = lambda n: json.loads((game / 'versions' / n / f'{n}.json').read_text('utf-8'))
van, fb = load('1.21.1'), load(fab)
libs = {}
for l in van['libraries'] + fb['libraries']:
    g, a, v, *c = l['name'].split(':')
    if any(r['action'] == 'allow' and r.get('os', {}).get('name', 'windows') != 'windows' for r in l.get('rules', [])): continue
    if c and ('arm64' in c[0] or 'x86' in c[0]): continue
    libs[(g, a, *c)] = game / 'libraries' / g.replace('.', '/') / a / v / f"{a}-{v}{'-' + c[0] if c else ''}.jar"
cp = os.pathsep.join(map(str, [*libs.values(), game / 'versions/1.21.1/1.21.1.jar']))
java = next((game / 'runtimes').glob('*/bin/java.exe'))
cmd = [str(java), '-Xmx3G', f'-Djdk.net.unixdomain.tmpdir={run}', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', cp, fb['mainClass'], '--version', 'test', '--gameDir', str(run), '--assetsDir', str(game / 'assets'), '--assetIndex', '17', '--accessToken', '0', '--username', 'SwTest', '--uuid', '0' * 32, '--width', '1100', '--height', '640']
p = subprocess.Popen(cmd, cwd=run, stdout=open(run / 'log.txt', 'wb'), stderr=subprocess.STDOUT)
try: code = p.wait(75)
except subprocess.TimeoutExpired: p.kill(); code = 'не уложилась в 75 с'
log = (run / 'log.txt').read_text('utf-8', 'replace').splitlines()
print(*[l[:260] for l in log if 'SWTEST' in l], f'код выхода: {code}', sep='\n')
bad = [l[:260] for l in log if 'ERROR' in l or 'Exception' in l or 'Caused' in l]; print(*bad[:15], sep='\n')
