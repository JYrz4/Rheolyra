"""Private acceptance fixture, never installs on Windows."""
import json, os, pathlib, shutil, socket, subprocess, tempfile, urllib.request
repo = pathlib.Path(__file__).resolve().parents[2]
os.chdir(repo)
assert subprocess.check_output(['node','--version'],text=True).strip()=='v'+(repo/'.node-version').read_text().strip()
with tempfile.TemporaryDirectory(prefix='rhe301-portable-') as name:
 root=pathlib.Path(name)
 app=root/'app'; server=root/'server'; server.mkdir()
 shutil.copytree(repo/'dist',app)
 for f in ('ohmnia-portable.mjs','static-server.mjs'): shutil.copyfile(repo/'scripts'/f,server/f)
 health=json.loads((app/'ohmnia-health.json').read_text())
 assert health['version']==json.loads((repo/'package.json').read_text())['version']
 with socket.socket() as sock:
  sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
 args=['node','--permission','--allow-fs-read='+str(app),'--allow-fs-read='+str(server),str(server/'ohmnia-portable.mjs'),str(port)]
 origin='http://127.0.0.1:'+str(port)
 def run():
  p=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
  ready=p.stdout.readline().strip()
  assert ready==f'OHMNIA_READY {port} '+health['buildId'], ready
  with urllib.request.urlopen(origin+'/ohmnia-health.json',timeout=5) as r:
   assert json.load(r)==health
   assert "connect-src 'none'" in r.headers['Content-Security-Policy']
  return p
 def stop(p):
  p.stdin.close(); p.wait(timeout=10)
  assert p.returncode==0
  with socket.socket() as s:
   assert s.connect_ex(('127.0.0.1',port))!=0
 p=run()
 try:
  env=dict(os.environ, OHMNIA_E2E_PORT=str(port),OHMNIA_E2E_EXTERNAL='1')
  subprocess.run(['npm','run','test:e2e'],env=env,check=True)
 finally:
  stop(p)
 p=run(); stop(p)
 victim=app/'index.html'; original=victim.read_bytes(); victim.write_bytes(original+b'X')
 p=subprocess.run(args,input='',capture_output=True,text=True,timeout=10)
 assert p.returncode and ('dañado o modificado' in p.stderr)
 print('PASS: actual portable server, pinned runtime version, verified build, Chromium, loopback and CSP, stop/reopen, rejects tampered index.', flush=True)
