import glob,os,sys,math,random
import numpy as np
from PIL import Image,ImageFilter,ImageEnhance
from scipy import ndimage as nd
from concurrent.futures import ProcessPoolExecutor as X
OUT=sys.argv[1]
def ground(a):
    op=lambda k,m:Image.open(f't/{a}_{k}.img').convert(m)
    d=np.asarray(op('d','RGB')).astype(float); l=d.mean(2); bl=nd.gaussian_filter(l,140,mode='wrap')
    d=np.clip(d*(1+.75*(l.mean()/bl-1))[...,None],0,255)
    n=np.asarray(op('n','RGB')); h=np.asarray(Image.open(f't/{a}_h.img').convert('L')).astype(float)
    lo,hi=np.percentile(h,[1,99]); h=np.clip((h-lo)/(hi-lo+1e-6)*255,0,255)
    Image.fromarray(d.astype('uint8')).save(f'{OUT}/ground/{a}_c.webp',quality=84,method=5)
    Image.fromarray(np.dstack([n[...,0],n[...,1],h]).astype('uint8')).save(f'{OUT}/ground/{a}_n.jpg',quality=88,subsampling=0)
def sprites(diff,alpha,mn=6000,th=100):
    d=Image.open(diff).convert('RGB').resize((1024,1024));a=Image.open(alpha).convert('L').resize((1024,1024));m=np.asarray(a)>th
    m=nd.binary_dilation(m,iterations=2);lab,n=nd.label(m);im=d.copy();im.putalpha(a);out=[]
    for i,s in enumerate(nd.find_objects(lab)):
        k=(lab[s]==i+1)
        if k.sum()<mn:continue
        c=im.crop((s[1].start,s[0].start,s[1].stop,s[0].stop));c.putalpha(Image.fromarray((np.asarray(c)[...,3]*k).astype('uint8')));out.append((s,c))
    return out
def shade(im,b,sat=1.,tint=(1,1,1)):
    a=np.asarray(im).astype(float);g=a[...,:3].mean(2,keepdims=True);a[...,:3]=np.clip((g+(a[...,:3]-g)*sat)*b*np.array(tint),0,255);return Image.fromarray(a.astype('uint8'))
def put(dst,spr,x,y,ang,size,b=1.,ax=.5,ay=1.,**k): # anchor point of sprite lands at x,y ; ang degrees clockwise from up
    r=size/spr.height;s=spr.resize((max(1,int(spr.width*r)),max(1,int(size))),Image.LANCZOS);s=shade(s,b,**k)
    L=int(max(s.size)*2.2);c=Image.new('RGBA',(L,L));c.paste(s,(int(L/2-s.width*ax),int(L/2-s.height*ay)));c=c.rotate(-ang,Image.BICUBIC)
    dst.alpha_composite(c.crop((int(L/2-x) if x<L/2 else 0,int(L/2-y) if y<L/2 else 0,L,L)),(max(0,int(x-L/2)),max(0,int(y-L/2))))
def foliage():
    rnd=random.Random(4);Z=512;S=lambda:Image.new('RGBA',(Z,Z))
    D=lambda m,n:f'm/{m}/textures/{n}_diff_1k.jpg'
    fir=[c for s,c in sprites(D('fir_tree_01','fir_tree_01_twig'),'al/fir_tree_01_twig_alpha_1k.png') if s[1].start>180 and s[0].start<800 and c.height<c.width*3 and .12<np.asarray(c)[...,3].mean()/255<.7]
    jac=[c for s,c in sprites(D('jacaranda_tree','jacaranda_tree_leaves'),'al/jacaranda_tree_leaves_alpha_1k.png')]
    isl=[c for s,c in sprites(D('island_tree_01','island_tree_01_leaves'),'al/island_tree_01_leaves_alpha_1k.png')]
    pac=[c for s,c in sprites(D('pachira_aquatica_01','pachira_aquatica_01_leaves'),'al/pachira_aquatica_01_leaves_alpha_1k.png') if s[1].stop<900 and s[0].stop<900]
    fern=[c for s,c in sprites(D('fern_02','fern_02'),'al/fern_02_alpha_1k.png')]
    ga=Image.open('al/grass_medium_01_alpha_1k.png').convert('L').resize((1024,1024));g=Image.open(D('grass_medium_01','grass_medium_01')).convert('RGB').resize((1024,1024));g.putalpha(ga)
    a=np.asarray(g).astype(float);a[...,3]*=np.clip((a[...,:3].max(2)-22)/30,0,1);a[:768]=0;a[:,830:]=0;a[:,:20]=0;m=nd.binary_dilation(a[...,3]>60,iterations=2);lab,n=nd.label(m);tuft=[]
    for i,q in enumerate(nd.find_objects(lab)):
        k=lab[q]==i+1
        if k.sum()>3500:c=a[q].copy();c[...,3]*=k;tuft.append(Image.fromarray(c.astype('uint8')))
    print(len(fir),len(jac),len(isl),len(pac),len(fern),[t.size for t in tuft])
    def branch(b=1.,**k):
        im=S();N=13
        for i in range(N):
            t=i/(N-1);y=500-t*300;
            for sd in ((-1,1) if t<.98 else (0,)):put(im,rnd.choice(fir),256,y,sd*(62-34*t),245*(1-t*.45)*(.9+rnd.random()*.2),b*(.62+.5*t),**k)
        return im
    def cluster(src,n,size,b,rad=215,**k):
        im=S()
        for i in range(n):
            t=i/n;a=rnd.random()*6.283;r=rad*math.sqrt(rnd.random())*(1-t*.25);x=256+math.cos(a)*r*.86;y=262+math.sin(a)*r*.8
            put(im,rnd.choice(src),x,y,math.degrees(a)+90+rnd.uniform(-50,50),size*(.8+.4*rnd.random()),b*(.38+.75*t)*(.9+.2*rnd.random()),ay=.5,**k)
        return im
    def frond():
        im=S();f=max([c for c in fern if c.height>3*c.width] or fern,key=lambda c:c.height);r=500/f.height;s=f.resize((int(f.width*r*2.6),500),Image.LANCZOS);q=np.asarray(s).copy();q[442:,:,3]=0;w=q.shape[1];col=np.nonzero(q[:200,:,3].sum(0)>0)[0];lo,hi=col.min(),col.max();q[:,:max(0,lo-30),3]=0;c=Image.fromarray(q);c=c.crop(c.getbbox()).resize((400,505),Image.LANCZOS);im.alpha_composite(c,(56,4));return shade(im,1.05)
    def tufts(b,n=7,**k):
        im=S()
        for i in range(n):t=rnd.choice(tuft);put(im,t,256+rnd.uniform(-95,95),505,rnd.uniform(-16,16),rnd.uniform(190,300),b*(.6+.5*i/n),**k)
        return im
    snow=branch(1.0,sat=.6);a=np.asarray(snow).astype(float);l=a[...,:3].mean(2);w=np.clip((nd.gaussian_filter(np.random.default_rng(2).random((Z,Z)),7)-.485)*22,0,1)*.85;w=w[...,None]
    a[...,:3]=a[...,:3]*(1-w)+np.array([222,232,240])*w*np.clip(.55+l/160,0,1)[...,None];snow=Image.fromarray(a.astype('uint8'))
    cells=[branch(1.0),cluster(isl,330,66,1.05,rad=265,sat=.95,tint=(.86,1.,.8)),cluster(jac,60,150,.95,rad=190),frond(),tufts(1.1),tufts(1.25,sat=.45,tint=(1.15,1.,.72)),snow,cluster(pac,34,170,1.1)]
    at=Image.new('RGBA',(2048,1024))
    for i,c in enumerate(cells):
        a=np.asarray(c).astype(float);al=a[...,3];col=a[...,:3]
        wsum=nd.gaussian_filter(al,12)+1e-3;bg=np.dstack([nd.gaussian_filter(col[...,q]*al,12)/wsum for q in range(3)]);avg=(col*al[...,None]).sum((0,1))/al.sum()
        far=(wsum<4)[...,None];bg=np.where(far,avg,bg);k=(al/255)[...,None];col=col*k+bg*(1-k)
        at.paste(Image.fromarray(np.dstack([np.clip(col,0,255),al]).astype('uint8')),(i%4*512,i//4*512))
    at.convert('RGB').save(f'{OUT}/props/foliage_c.webp',quality=88);at.getchannel('A').save(f'{OUT}/props/foliage_a.png',optimize=True)
    v=Image.new('RGBA',at.size,(110,110,120,255));v.alpha_composite(at);v.convert('RGB').save('fol.png')
    b=Image.open('m/fir_tree_01/textures/fir_tree_01_bark_diff_1k.jpg').resize((256,256)).save(f'{OUT}/props/bark.webp',quality=80)
def armour(): # wear map for units: r = scratched steel tone, g = rust and chips, b = plate relief
    z=512;op=lambda f,m:np.asarray(Image.open(f).convert(m).resize((z,z),Image.LANCZOS)).astype(float)
    l=op('t/metal_plate_02_d.img','L');l=l/np.maximum(nd.gaussian_filter(l,40,mode='wrap'),1)*118
    r=op('t/rusty_metal_02_d.img','RGB');ru=np.clip((r[...,0]-r[...,2]-25)*1.7,0,255);h=op('t/metal_plate_02_h.img','L');h=(h-h.min())/(h.max()-h.min()+1e-6)*255
    Image.fromarray(np.dstack([np.clip(l,0,255),ru,h]).astype('uint8')).save(f'{OUT}/props/armour.webp',quality=88)
if __name__=='__main__':
    foliage();armour()
    if len(sys.argv)>2:sys.exit()
    with X(8) as x:list(x.map(ground,sorted({os.path.basename(f)[:-6] for f in glob.glob('t/*_d.img')})))
