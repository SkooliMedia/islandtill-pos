"""Builds the three versions of IslandTill from src/app.html:
  www/index.html     back office website (islandtill.netlify.app)
  www/hq/index.html  platform admin, private address (islandtill.netlify.app/hq/)
  www/register/      register as an installable web app (islandtill.netlify.app/register/)
  app/               register-only Android app (Capacitor webDir)
Run: python tools/build.py"""
import os, re, shutil
src = open('src/app.html', encoding='utf-8').read()

def mode(html, m, extra=''):
    i = html.index('<script')
    return html[:i] + f"<script>window.ISLANDTILL_MODE='{m}'</script>\n{extra}" + html[i:]

def retitle(html, title):
    return re.sub(r'<title>[^<]*</title>', f'<title>{title}</title>', html, count=1)

os.makedirs('www/hq', exist_ok=True)
open('www/index.html', 'w', encoding='utf-8').write(mode(retitle(src, 'IslandTill Back Office'), 'office'))
hq = mode(retitle(src, 'IslandTill HQ'), 'admin', '<meta name="robots" content="noindex, nofollow">\n')
hq = hq.replace('"img/', '"../img/').replace("'img/", "'../img/").replace('href="manifest.webmanifest"', 'href="../manifest.webmanifest"')
open('www/hq/index.html', 'w', encoding='utf-8').write(hq)

# Register web app: own manifest + service worker so it installs to the home screen and opens offline
os.makedirs('www/register', exist_ok=True)
web = mode(retitle(src, 'IslandTill POS'), 'register')
web = web.replace('"img/', '"../img/').replace("'img/", "'../img/")
web = web.replace('<link rel="manifest" href="manifest.webmanifest">', '<link rel="manifest" href="manifest.webmanifest">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="IslandTill POS">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">')
web = web.replace('</body>', "<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))</script>\n</body>")
open('www/register/index.html', 'w', encoding='utf-8').write(web)

if os.path.isdir('app'): shutil.rmtree('app')
shutil.copytree('www/img', 'app/img')
reg = mode(retitle(src, 'IslandTill POS'), 'register').replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
open('app/index.html', 'w', encoding='utf-8').write(reg)
print('Built www/index.html (back office), www/hq/index.html (admin), www/register/ (register web app), app/index.html (register Android app)')
