from playwright.sync_api import sync_playwright
p=sync_playwright().start()
b=p.chromium.launch(channel="msedge")
c=b.new_context(viewport={"width":1440,"height":810},record_video_dir="RoleFlip-clips")
t=c.new_page()
t.set_default_timeout(9000)
def go(path):
 t.goto("https://roleflip.trinhnhatminh.id.vn"+path,wait_until="domcontentloaded",timeout=35000)
 t.wait_for_timeout(2200)
def info():
 print(t.url,t.locator('body').inner_text()[:350],t.locator('button').evaluate_all("bs=>bs.map(b=>b.ariaLabel||b.title||b.innerText).slice(-12)"),flush=True)
go("/")
info()
