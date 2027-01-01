"""Run from repo root: python tools/roadside.py Fuji-*.zip
Needs laspy[lazrs], numpy, scipy, and Node as used by check-profile.mjs.
Class 2 only. Grid pitch 2 m. Unknown CRS assumed EPSG:6676.
"""
import io
import json
import subprocess
import sys
import zipfile
from pathlib import Path

import laspy
import numpy as np
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

js = """
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
registerHooks({resolve:(name,c,next)=>next(/^\\.{1,2}\\/[a-z0-9/]+$/.test(name)?name+'.ts':name,c)});
const {roadNetwork}=await import('./src/elevation.ts');
const {TUNNELS}=await import('./src/tunnels.ts');
const read=name=>JSON.parse(readFileSync('public/'+name+'.json'));
const {ring}=roadNetwork(read('world'),read('profile'),read('ring-survey').stretches,read('ring-align'));
console.log(JSON.stringify([TUNNELS,ring.pts.map(({x,z},i)=>[x,z,ring.survey.rows[i]?.k||0])]));
"""
portals, ring = json.loads(subprocess.check_output(['node','--input-type=module','-e',js]))
road = np.array(ring)
tree = cKDTree(road[:, :2])
protected = road[:, 2] > 0
for ends in portals:
    a, b = sorted(tree.query(ends)[1])
    protected[a:b+1] = True

tiles = {}
for path in sorted(sys.argv[1:]):
    with zipfile.ZipFile(path) as archive:
        for name in archive.namelist():
            if not name.endswith('.laz') or name.startswith('__MACOSX/'):
                continue
            if name in tiles:
                raise ValueError(name)
            cloud = laspy.read(io.BytesIO(archive.read(name)))
            mask = np.asarray(cloud.classification) == 2
            tiles[name] = np.column_stack((np.asarray(cloud.x)[mask]-22674.479907,
                                            -53224.122592-np.asarray(cloud.y)[mask],
                                            np.asarray(cloud.z)[mask]))
if len(tiles) != 64:
    raise ValueError('Expected all 64 clipped tiles')
points = np.concatenate(list(tiles.values()))
# Sort within each cell for a robust median, ignoring isolated returns.
xy, inv, count = np.unique(np.rint(points[:,:2]/2).astype(int), axis=0,
                            return_inverse=True, return_counts=True)
sorted_z = points[np.lexsort((points[:,2],inv.ravel())),2]
start = count.cumsum()-count
z = (sorted_z[start+count//2]+sorted_z[start+(count-1)//2])/2
dist, index = tree.query(xy*2)
ok = (count>=6)&(dist>=6)&(dist<29)&~protected[index]
# Keep a buffer around MMS and tunnel portals even on curved sections.
ok &= cKDTree(road[protected,:2]).query(xy*2)[0]>36
xy, z = xy[ok], z[ok]
idx = xy-xy.min(axis=0)+1
solid = np.zeros(idx.max(axis=0)+2, bool)
solid[tuple(idx.T)] = True
weight = np.minimum(distance_transform_edt(solid)[tuple(idx.T)]/4,1)
# Signed x/2, z/2, altitude in decimetres, confidence in thousandths.
out = np.rint(np.column_stack((xy,z*10,weight*1000))).astype('<i2')
print(len(points),len(out),z.min(),z.max())
out.tofile(Path('public/roadside.bin'))
