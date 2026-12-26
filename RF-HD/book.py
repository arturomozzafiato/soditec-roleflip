from pathlib import Path
import base64,html
from zipfile import ZipFile,ZIP_DEFLATED
h="""<!doctype html><html lang=vi><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>RoleFlip • Tập thuyết trình</title><style>body{background:#eef3fa;color:#192841;font:18px/1.55 Segoe UI,Arial;margin:0}main{margin:auto;max-width:1120px;padding:1em}section{margin:2rem 0 4rem;scroll-margin-top:5rem}img,video{display:block;width:100%;border-radius:16px}nav{position:sticky;top:0;z-index:2;background:#eef3fa;padding:12px 0;display:flex;gap:15px;flex-wrap:wrap}a{color:#1451b7;text-decoration:none}details{background:white;border-radius:14px;padding:18px;margin:12px 0}summary{font-weight:650;cursor:pointer;color:#1756ba}p{margin:12px 0}small{color:#586579}</style><main><nav><b>RoleFlip</b><a href=#s1>Mở bài</a><a href=#s6>Thử sức</a><a href=#s10>Người học</a><a href=#s15>Giảng viên</a><a href=#s21>Thí điểm</a></nav><small>Ảnh thu nhỏ từ Canva ở các trang 1 và 24. Các video có phụ đề và nhạc nền.</small>"""
with ZipFile('RoleFlip-Human.zip','w',ZIP_DEFLATED) as z:
 for i,line in enumerate(Path('notes-human.txt').read_text(encoding='utf-8-sig').splitlines(),1):
  video=i in [10,13,15,18]
  f=Path(f'h{i}.mp4' if video else f'can{i}.png' if i in [1,24] else f'h{i}.png')
  z.write(f,f.name)
  tag=f'<video controls playsinline preload="metadata" src="{f}"></video>' if video else f'<img loading=lazy src="{f}">'
  h+=f'<section id=s{i}><small>TRANG {i:02} / 24</small>{tag}<details open><summary>Lời dẫn gợi ý</summary><p>{html.escape(line.split(". ",1)[-1])}</p></details></section>'
 h+='</main><script>document.addEventListener("play",e=>document.querySelectorAll("video").forEach(v=>{if(v!==e.target)v.pause()}),true)</script></html>'
 Path('RoleFlip-Human.html').write_text(h,encoding='utf8')
 z.write('RoleFlip-Human.html');z.write('notes-human.txt')

