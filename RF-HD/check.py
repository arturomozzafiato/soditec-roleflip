from PIL import Image
import glob
im=Image.new('RGB',(1200,1130))
for i,f in enumerate(sorted(glob.glob('h*.png'),key=lambda f:int(f[1:-4]))):im.paste(Image.open(f).resize((398,224)),(400*(i%3),226*(i//3)))
im.save('ha.jpg',quality=92)
