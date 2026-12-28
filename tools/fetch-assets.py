import json,subprocess
from concurrent.futures import ThreadPoolExecutor as X
cu=lambda u,o=None:subprocess.run(['curl','-sS','-m','100','-A','asset-fetch/1.0']+(['-o',o] if o else [])+[u],capture_output=True).stdout
info=lambda a:json.loads(cu(f'https://api.polyhaven.com/files/{a}'))
T='rocky_terrain_02 brown_mud_leaves_01 mossy_rock coast_sand_01 sandy_gravel_02 dry_ground_rocks rock_face_03 mud_cracked_dry_03 snow_02 snow_field_aerial rock_08 snow_03 forrest_ground_01 rock_boulder_dry burned_ground_01 terrain_red_01 dry_riverbed_rock rock_boulder_cracked metal_plate_02 metal_plate rusty_metal_02'.split()
def t(a):
    d=info(a);o=[]
    for k,n in (('Diffuse','d'),('nor_gl','n'),('Displacement','h'),('Rough','r')):
        if k in d:o.append((d[k]['1k']['jpg' if 'jpg' in d[k]['1k'] else 'png']['url'],f't/{a}_{n}.img'))
        else:print(a,'no',k,list(d))
    return o
H={'green':'kloofendal_48d_partly_cloudy_puresky','desert':'qwantani_late_afternoon_puresky','ice':'kloofendal_43d_clear_puresky','tropic':'kloppenheim_06_puresky','lava':'industrial_sunset_puresky','metal':'overcast_soil_puresky'}
def h(k):
    return [(info(H[k])['hdri']['1k']['hdr']['url'],f'h/{k}.hdr')]
def al(a):
    d=info(a);o=[]
    def walk(x,p):
        for k,v in x.items():
            if isinstance(v,dict):
                if 'url' in v and 'alpha' in v['url'].lower() and '_1k' in v['url']:o.append((v['url'],'al/'+v['url'].split('/')[-1]))
                else:walk(v,p+[k])
    walk(d,[]);return o
with X(10) as x:
    J=[j for l in list(x.map(t,T))+list(x.map(h,H))+list(x.map(al,['fir_tree_01','jacaranda_tree','grass_medium_01','island_tree_01','pachira_aquatica_01','fern_02','shrub_04','pine_tree_01'])) for j in l]
    J=list({o:(u,o) for u,o in J}.values());list(x.map(lambda j:cu(*j),J))
