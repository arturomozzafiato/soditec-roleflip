import base64,json,html
from pathlib import Path
rows=json.loads(Path('flow.json').read_text(encoding='utf-8-sig'))
seq=[1,2,3,4,5,9,10,11,12,6,13,7,14,8,15,17,16,18,19,20,23,21,22,24]
h="""<!doctype html><html lang=vi><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>RoleFlip • Mạch kể 24 trang</title><style>*{box-sizing:border-box}body{background:#f2f6fc;color:#16243b;font:17px/1.53 Segoe UI,Arial;margin:0}main{max-width:1300px;margin:auto;padding:2vw}header{padding:2rem 0 1rem}h1{font-size:clamp(30px,4vw,56px);line-height:1.1;margin:12px 0 24px}nav{display:flex;gap:20px;flex-wrap:wrap;position:sticky;top:0;background:#f2f6fc;padding:15px 0;z-index:2}a{color:#185ac9;text-decoration:none}article{background:white;padding:22px;display:grid;grid-template-columns:53% 1fr;gap:24px;border-radius:20px;margin:18px 0;scroll-margin-top:76px;break-inside:avoid}img,video{width:100%;display:block;border-radius:10px}small,b{color:#126556;font-weight:650}h2{margin:0 0 16px;font-size:23px}blockquote{background:#e9f2ff;color:#163f83;margin:12px 0 0;padding:15px;border-radius:10px}p{margin:6px 0 14px}summary{cursor:pointer}details{margin:12px 0}@media(max-width:840px){article{display:block}}@media print{nav{display:none}article{display:block;break-after:page}img,video{width:80%}}</style><main><header><small>ROLEFLIP　/　HACKATHON 2026</small><h1>“Em hiểu rồi” nghĩa là gì?</h1>24 trang • Mỗi câu chuyển ý được nói trước khi sang trang tiếp theo. Nhấn phát ở bốn trang video.</header><nav><a href=#s1>01 Vấn đề</a><a href=#s6>06 Người học</a><a href=#s10>10 Câu đố</a><a href=#s15>15 Giảng viên</a><a href=#s20>20 Bằng chứng</a><a href=#s24>24 Thí điểm</a></nav>"""
for n,(k,row) in enumerate(zip(seq,rows),1):
 t,aim,say,link=map(html.escape,row);v=k in [10,13,15,18]
 f=Path(f'flow{n}.png')
 if not f.exists():f=Path(f'h{k}.mp4' if v else f'can{k}.png' if k in (1,24) else f'h{k}.png')
 u='data:'+('video/mp4' if v else 'image/png')+';base64,'+base64.b64encode(f.read_bytes()).decode()
 tag=f'<video controls playsinline preload="metadata" src="{u}"></video>' if v else f'<img loading="lazy" src="{u}">'
 h+=f'<article id=s{n}><section><h2>{n:02}　{t}</h2>{tag}</section><section><small>Ý CHÍNH</small><p>{aim}</p><small>LỜI DẪN</small><p>{say}</p><blockquote><b>{"Nối sang trang "+str(n+1) if n<24 else "Kết bài"}</b><br>{link}</blockquote></section></article>'
h+='</main><script>document.addEventListener("play",e=>document.querySelectorAll("video").forEach(v=>{if(v!==e.target)v.pause()}),true)</script></html>'
assert h.count('<article')==24 and h.count('<video')==4
Path('RoleFlip-Flow.html').write_text(h,encoding='utf8')
Path('RoleFlip-Flow.md').write_text('# RoleFlip • Mạch thuyết trình\n\n'+'\n\n'.join(f'## {i}. {r[0]}\n\n**Ý chính** — {r[1]}\n\n{r[2]}\n\n> {r[3]}' for i,r in enumerate(rows,1)),encoding='utf8')
