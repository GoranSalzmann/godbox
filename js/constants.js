// Grid shape shared by every module. Y is up. Cell (x,y,z) occupies [x,x+1) in world units.
export const W = 160, H = 96, D = 160;
export const N = W * H * D;
export const CS = 16; // chunk edge, in cells
export const CW = W / CS, CH = H / CS, CD = D / CS, CN = CW * CH * CD;
export const SX = 1, SZ = W, SY = W * D; // index strides
export const idx = (x, y, z) => x + W * (z + D * y);
export const inb = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < D;
export const cidx = (cx, cy, cz) => cx + CW * (cz + CD * cy);
// Heat is one byte per cell. 60 is ambient.
export const AMBIENT = 60;
// Boxes (creatures, debris, particles) are Float32 rows:
// centre x,y,z | full size sx,sy,sz | yaw radians | r,g,b 0..1 | emissive 0..4 | alpha 0..1
export const BOX = 12;
// Bytes per chunk in a frame message: CS^3 cells, 2 bytes each (material, heat),
// ordered x fastest, then z, then y, the same order as idx().
export const CHUNK_BYTES = CS * CS * CS * 2;
