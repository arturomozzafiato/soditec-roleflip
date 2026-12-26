from playwright.sync_api import sync_playwright
from pathlib import Path
import time,traceback
p=sync_playwright().start();b=p.chromium.launch(channel="msedge")
base='http://127.0.0.1:3167'
site='https://roleflip.trinhnhatminh.id.vn'
def rec(n):
 global c,t,start
 c=b.new_context(viewport=dict(width=1440,height=810),device_scale_factor=1.5)
 t=c.new_page();start=time.time();t.set_default_timeout(30000)
 def mark(s,delay=2500):
  t.wait_for_timeout(1100);print(n,s,t.url,flush=True);t.screenshot(path=f'{n}-{len(list(Path().glob(str(n)+chr(45)+chr(42)+chr(46)+chr(112)+chr(110)+chr(103))))}.png');t.wait_for_timeout(6000 if s=='send' else 100)
 def click(el):
  el=el.first;el.scroll_into_view_if_needed();a=el.bounding_box();t.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2,steps=18);el.click()
 try:
  if n==1:
   t.goto(site,wait_until='domcontentloaded');t.wait_for_timeout(6500);mark('home')
   click(t.locator('button').last);mark('dock')
   click(t.get_by_label("Hiện hội thoại"));mark('chat')
   q=t.get_by_placeholder("Nhập câu hỏi",exact=False);q.press_sequentially("Mình nên bắt đầu học với RoleFlip thế nào?",delay=85);mark('typed',1200);q.press('Enter');mark('send',9500);print(t.locator("body").inner_text()[-380:])
  elif n==2:
   t.goto(base+'/demo');t.wait_for_timeout(2000);mark('demo')
   for x in ['2. Tính trung bình','3. Tìm điểm giữa','6, vì','Kiểm tra']:
    click(t.get_by_text(x));mark(x,3200)
   mark('done',1500)
  else:
   t.goto(base+'/login');click(t.get_by_text('GV mẫu'));click(t.locator('form button[type=submit]'));t.wait_for_url('**/teacher');t.wait_for_timeout(2000);mark('teacher')
   if n==3:
    t.goto(base+'/teacher/ai-course');mark('studio',3500)
    t.locator('input[type=file]').set_input_files(next(Path('../public').rglob("latex-buoi1.pdf")));mark('pdf')
    t.locator("input").nth(1).fill('LaTeX cơ bản');mark('name')
    click(t.get_by_role('switch').last);mark('publish',1500);click(t.get_by_role('switch').first);mark('manual')
    t.locator('select').select_option(index=3);mark('range')
   else:
    click(t.get_by_text('Thư viện bài giảng'));mark('library')
    click(t.get_by_text('Hộp thư báo cáo'));mark('inbox')
    click(t.get_by_text('Làm mới'));mark('refresh')
    t.mouse.wheel(0,330);mark('scroll')
    click(t.get_by_text('Báo cáo',exact=True));mark('detail',3500)
    print(t.locator("body").inner_text()[-380:])
 except:traceback.print_exc()
 finally:
  mark('end',400);c.close()
for n in [2,3,4,1]:rec(n)
b.close();p.stop()
