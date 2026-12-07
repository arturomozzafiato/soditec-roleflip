"""Optional media build. Requires Pillow, edge-tts, gTTS and imageio-ffmpeg."""
import asyncio
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import wave
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import edge_tts
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'lessons'
OUT.mkdir(parents=True, exist_ok=True)
FF = imageio_ffmpeg.get_ffmpeg_exe()
FONT = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
def font(size, bold=False):
    file = FONT / ('segoeuib.ttf' if bold else 'segoeui.ttf')
    return ImageFont.truetype(str(file) if file.exists() else ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf'),size)

def chart(size=(1080,660), numbers=(2,4,6,8,10), highlight=2):
    w,h=size
    im=Image.new('RGB',size,'#dfd1f1')
    d=ImageDraw.Draw(im)
    for y in range(h):
        a=y/h
        d.line((0,y,w,y), fill=(int(234-33*a),int(220-45*a),int(250-23*a)))
    for y in range(26,h,23):
        for x in range(18,w,23):
            d.ellipse((x,y,x+2,y+2),fill='#bca5d4')
    # The five book spines share the same baseline; their heights encode pages read.
    width=w*0.102
    depth=w*0.047
    rise=w*0.029
    base=h*0.79
    start=w*.15
    shadow=Image.new('RGBA',size)
    s=ImageDraw.Draw(shadow)
    for i in range(len(numbers)):
        x=start+i*w*.134
        s.polygon([(x,base),(x+width,base),(x+width+depth*2.7,base+rise*.5),(x+depth*2,base+rise*.72)],fill=(42,21,60,90))
    im=Image.alpha_composite(im.convert('RGBA'),shadow.filter(ImageFilter.GaussianBlur(9))).convert('RGB')
    d=ImageDraw.Draw(im)
    for i,n in enumerate(numbers):
        x=start+i*w*.134
        y=base-h*.55*n/max(numbers)
        face,side,top=('#ff955e','#b95036','#ffc39b') if i==highlight else [('#7d5ba2','#503566','#aa8bca'),('#9577ba','#624781','#c2a6d9'),('#9d81be','#684c83','#c9acdf'),('#735394','#4b3265','#a389b9'),('#5b407c','#3d2754','#9279aa')][i]
        d.polygon([(x,y),(x+width,y),(x+width,base),(x,base)],fill=face)
        d.polygon([(x+width,y),(x+width+depth,y-rise),(x+width+depth,base-rise),(x+width,base)],fill=side)
        d.polygon([(x,y),(x+depth,y-rise),(x+depth+width,y-rise),(x+width,y)],fill=top)
        d.line((x+7,y+6,x+7,base-5), fill=top,width=2)
        d.text((x+width*.5,base+h*.053),str(n),fill='#42314e',font=font(int(h*.047),True),anchor='mm')
    return im

def wrap(draw, message, fnt, width):
    lines=['']
    for word in message.split():
        candidate=(lines[-1]+' '+word).strip()
        if lines[-1] and draw.textlength(candidate,font=fnt)>width: lines.append(word)
        else: lines[-1]=candidate
    return '\n'.join(lines)

def card(i,seg,tmp):
    topics=['Chia đều số trang','Sắp xếp để tìm trung vị','Một giá trị khác biệt','Chọn số phù hợp']
    ix=min(i//3,3)
    im=Image.new('RGB',(1280,720),'#faf7fc')
    d=ImageDraw.Draw(im)
    d.rounded_rectangle((48,46,91,89),radius=12,fill='#593a77')
    d.text((69,65),'R',fill='white',font=font(26,True),anchor='mm')
    d.text((108,46),'RoleFlip',font=font(29,True),fill='#33233e')
    d.text((1223,65),'THỐNG KÊ',font=font(22,True),fill='#705d7a',anchor='rm')
    d.text((50,113),topics[ix],font=font(52,True),fill='#31233d')
    nums=(10,2,8,4,6) if i==3 else ((2,4,6,8,40) if i>=6 else (2,4,6,8,10))
    pic=chart((610,386),nums,4 if i>=6 else 2)
    im.paste(pic,(617,205))
    d=ImageDraw.Draw(im)
    d.multiline_text((52,260),wrap(d,seg['text'],font(33),510),font=font(33),spacing=12,fill='#44354e')
    d.line((52,648,1223,648),fill='#dfd6e4',width=3)
    d.line((52,648,int(52+1171*(i+1)/10),648),fill='#8152a9',width=5)
    d.text((52,660),'Trung bình và trung vị',font=font(19),fill='#6c5978')
    im.save(tmp / f'{i}.png')

async def say(text,path):
    try:
        await edge_tts.Communicate(text,'vi-VN-HoaiMyNeural',rate='+10%').save(str(path))
        if path.stat().st_size>0:return
    except Exception:
        pass
    from gtts import gTTS
    await asyncio.to_thread(gTTS(text,lang='vi',timeout=15).save,str(path))

async def main():
    data=json.loads(subprocess.check_output(['node','--experimental-strip-types','--input-type=module','-e',"import {demo} from './lib/demo.ts'; console.log(JSON.stringify(demo))"],cwd=ROOT,encoding='utf-8'))
    chart().save(OUT/'thong-ke.webp',quality=90)
    with tempfile.TemporaryDirectory() as temp:
        tmp=Path(temp)
        items=data['segments']
        jobs=[(seg['text'],tmp/f'{i}.mp3') for i,seg in enumerate(items)]
        jobs.extend((cp['prompt'],OUT/(cp['id']+'.mp3')) for cp in data['checkpoints'])
        sem=asyncio.Semaphore(3)
        async def voice(t,p):
            async with sem: await say(t,p)
        if '--reuse-audio' in sys.argv:
            for i,seg in enumerate(items):
                subprocess.run([FF,'-v','error','-y','-ss',str(seg['start']),'-i',str(OUT/'trung-binh-trung-vi.mp4'),'-t',str(seg['end']-seg['start']),'-vn','-ar','24000','-ac','1',str(tmp/f'{i}-source.wav')],check=True)
        else:
            await asyncio.gather(*(voice(t,p) for t,p in jobs))
        for i,seg in enumerate(items):
            card(i,seg,tmp)
            pcm=tmp/f'{i}.wav'
            source=tmp/(f'{i}-source.wav' if '--reuse-audio' in sys.argv else f'{i}.mp3')
            subprocess.run([FF,'-v','error','-y','-i',str(source),'-ar','24000','-ac','1',str(pcm)],check=True)
            with wave.open(str(pcm),'rb') as inp: duration=inp.getnframes()/inp.getframerate()
            slot=seg['end']-seg['start']
            speed=1 if '--reuse-audio' in sys.argv else max(1,duration/(slot-.26))
            subprocess.run([FF,'-v','error','-y','-i',str(pcm),'-af',f'atempo={speed:.4f},apad','-t',str(slot),str(tmp/f'{i}-timed.wav')],check=True)
            subprocess.run([FF,'-v','error','-y','-loop','1','-framerate','12','-i',str(tmp/f'{i}.png'),'-t',str(slot),'-c:v','libx264','-preset','veryfast','-tune','stillimage','-pix_fmt','yuv420p',str(tmp/f'{i}.mp4')],check=True)
        (tmp/'concat.txt').write_text('\n'.join(f"file '{i}.mp4'" for i in range(len(items))))
        with wave.open(str(tmp/'narration.wav'),'wb') as narration:
            narration.setparams((1,2,24000,0,'NONE','not compressed'))
            for i in range(len(items)):
                with wave.open(str(tmp/f'{i}-timed.wav'),'rb') as clip:
                    narration.writeframes(clip.readframes(clip.getnframes()))
        subprocess.run([FF,'-v','error','-y','-f','concat','-safe','0','-i',str(tmp/'concat.txt'),'-i',str(tmp/'narration.wav'),'-c:v','copy','-c:a','aac','-movflags','+faststart',str(OUT/'trung-binh-trung-vi.mp4')],check=True)
    def ts(n):return f'00:{n//60:02}:{n%60:02}.000'
    (OUT/'trung-binh-trung-vi.vtt').write_text('WEBVTT\n\n'+'\n\n'.join(f"{ts(s['start'])} --> {ts(s['end'])}\n{s['text']}" for s in items)+'\n',encoding='utf-8')
if __name__=='__main__':asyncio.run(main())
