"""Refresh the prerecorded Vietnamese feedback used by the local rubric."""
import asyncio
import hashlib
import importlib.util
import json
from pathlib import Path
import re
spec=importlib.util.spec_from_file_location('demo_media',Path(__file__).with_name('generate-demo.py'))
media=importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)

async def main():
    root=media.ROOT
    code=(root/'lib'/'fein.ts').read_text(encoding='utf-8')
    sections=[code.split('function demoRubric',1)[1].split('type JsonSchema',1)[0],code.split('export async function evaluateTurn',1)[1].split('function proposedText',1)[0]]
    # Composed two-turn responses, named corrections and published openers are
    # also used by existing lesson versions and must survive a media rebuild.
    manifest = root / 'lib' / 'sample-audio.json'
    lines = set(json.loads(manifest.read_text(encoding='utf-8'))) if manifest.exists() else set()
    for section in sections:
        lines.update(x for x in re.findall(r"'([^'\n]{20,})'",section) if x.endswith(('.','?')) and ' ' in x and not x.startswith('Chưa có học liệu'))
    prefix='Khi xem lại đoạn này, hãy thử lại theo gợi ý. '
    suffix=' Giảng viên có thể đối chiếu phần giải thích này.'
    rubrics=[t for t in lines if t.startswith(('Bạn đã nhắc','Hãy hình dung','Hãy thử đổi','Khi đổi','Hãy nhìn'))]
    generic=[t for t in lines if t.startswith(('Hãy dùng một ví dụ','Hãy chỉ ra một bước','Bạn sẽ chọn cách'))]
    lines.discard(suffix)
    lines.update(prefix+t for t in rubrics)
    lines.update(t+suffix for t in generic)
    lines.update(prefix+t+suffix for t in generic)
    result={}
    sem=asyncio.Semaphore(3)
    async def render(text):
        key=hashlib.sha256(text.encode()).hexdigest()[:14]+'.mp3'
        file=media.OUT/'feedback'/key
        file.parent.mkdir(exist_ok=True)
        async with sem:
            if not file.exists() or file.stat().st_size<1000:await media.say(text,file)
        result[text]='/lessons/feedback/'+key
    await asyncio.gather(*(render(t) for t in lines))
    (root/'lib'/'sample-audio.json').write_text(json.dumps(result,ensure_ascii=False,indent=2,sort_keys=True)+'\n',encoding='utf-8')
if __name__=='__main__':asyncio.run(main())
