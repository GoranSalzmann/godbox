// GODBOX renderer. Raw WebGL2.
// Frame: voxel/occupancy/light uploads -> light propagation -> opaque boxes (small G-buffer)
// -> raymarch (reads that G-buffer, writes HDR colour + depth) -> alpha boxes, bolts -> bloom -> tonemap + lens -> FXAA/upscale.
import { W, H, D, CS, CW, CD, CN, BOX, CHUNK_BYTES } from './constants.js';
import { MATS, MID } from './materials.js';

const BASE = 32;                 // extra rock layers under the world, renderer only
const TH = H + BASE;             // texture height
const LC = 4;                    // light / occupancy cell edge
const LW = W / LC, LD = D / LC, LH = TH / LC, LB = BASE / LC;
const TX = 8, TY = Math.ceil(LH / TX), AW = LW * TX, AH = LD * TY; // light volume packed as a 2D atlas of y layers
const MAXL = 16, BLOOM = 6;

// ---------------------------------------------------------------- shaders
const HEAD = (fallback) => `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler3D;
#define W ${W}
#define D ${D}
#define TH ${TH}
#define BASE ${BASE}.
#define LW ${LW}
#define LD ${LD}
#define LH ${LH}
#define TX ${TX}
const ivec3 DIM=ivec3(W,TH,D);
${fallback ? `
vec4 enc(vec4 c){return vec4(sqrt(clamp(c.rgb/12.,0.,1.)),c.a);} vec3 dec(vec3 c){return c*c*12.;}` : `
vec4 enc(vec4 c){return vec4(min(c.rgb,vec3(800.)),c.a);} vec3 dec(vec3 c){return c;}`}
float h13(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h12(i),h12(i+vec2(1,0)),f.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),f.x),f.y);}
`;

// Light volume lookup, p in march space (world + BASE on y)
const VOL = `
uniform sampler2D uVol;
vec4 vol(vec3 p){
  vec2 c=clamp(p.xz*.25,vec2(.5),vec2(float(LW),float(LD))-.5);
  float y=clamp(p.y*.25-.5,0.,float(LH)-1.001); float l=floor(y),f=y-l;
  vec2 o0=vec2(mod(l,float(TX)),floor(l/float(TX)))*vec2(LW,LD); l+=1.;
  vec2 o1=vec2(mod(l,float(TX)),floor(l/float(TX)))*vec2(LW,LD);
  vec2 s=1./vec2(${AW}.,${AH}.);
  vec4 r=mix(textureLod(uVol,(o0+c)*s,0.),textureLod(uVol,(o1+c)*s,0.),f);
  // past the edge of the slab there is open sky, less of it further down
  vec2 e=max(-p.xz,p.xz-vec2(W,D)); float out1=clamp(max(e.x,e.y)*.6,0.,1.)*mix(.4,.95,smoothstep(0.,40.,p.y));
  vec3 g=dec(r.rgb); g/=1.+.13*max(g.r,max(g.g,g.b)); // soft knee so lamps tint their surroundings instead of bleaching them
  return vec4(g,max(r.a,max(out1,smoothstep(float(TH)-4.,float(TH),p.y))));
}`;

const LIGHTING = `
uniform vec3 uSun,uSunCol,uSkyCol,uGndCol; uniform float uNight,uStorm,uFlash,uTime;
uniform vec4 uLP[${MAXL}]; uniform vec3 uLC[${MAXL}]; uniform int uNL;
vec3 ambient(vec3 n,float sky){return mix(uGndCol,uSkyCol,n.y*.5+.5)*sky;}
vec3 points(vec3 p,vec3 n,float wrap){
  vec3 s=vec3(0);
  for(int i=0;i<uNL;i++){vec3 d=uLP[i].xyz-p;float r=uLP[i].w,q=dot(d,d);if(q>r*r)continue;
    float a=1.-q/(r*r);s+=uLC[i]*a*a*max(0.,(dot(n,d)/sqrt(q+.5)+wrap)/(1.+wrap));}
  return s;
}
vec3 ember(float h){ // h 0..1: dull red to white-yellow
  return vec3(1.,.16,.02)*smoothstep(0.,.3,h)*(.35+h*1.6)+vec3(.6,.55,.12)*smoothstep(.35,.85,h)*1.6+vec3(.3,.5,.6)*smoothstep(.75,1.,h);}
`;

const VS_FULL = `#version 300 es
out vec2 uv; void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}`;

const FS_PROP = `
uniform sampler2D uPrev,uSeed; out vec4 o;
vec4 L(ivec3 c){ // c = x,layer,z
  if(c.x<0||c.z<0||c.x>=LW||c.z>=LD||c.y>=LH)return vec4(0,0,0,1);
  if(c.y<0)return vec4(0,0,0,.25);
  vec4 r=texelFetch(uPrev,ivec2(c.y%TX,c.y/TX)*ivec2(LW,LD)+c.xz,0);return vec4(dec(r.rgb),r.a);
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),t=p/ivec2(LW,LD),q=p-t*ivec2(LW,LD); int l=t.x+t.y*TX;
  if(l>=LH){o=vec4(0);return;}
  ivec3 c=ivec3(q.x,l,q.y);
  vec4 sd=texelFetch(uSeed,p,0); float T=1.-sd.a*sd.a*.88;
  vec4 up=L(c+ivec3(0,1,0)),dn=L(c-ivec3(0,1,0));
  vec4 s=L(c+ivec3(1,0,0))+L(c-ivec3(1,0,0))+L(c+ivec3(0,0,1))+L(c-ivec3(0,0,1));
  vec3 rgb=sd.rgb*sd.rgb*8.+T*.982*(up.rgb+dn.rgb+s.rgb)/6.;
  float a=T*mix((s.a+dn.a)*.2,up.a,.55);
  o=enc(vec4(rgb,min(1.,a+.012)));
}`;

const BOXCOMMON = `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
layout(location=2) in vec3 iP; layout(location=3) in vec3 iS; layout(location=4) in vec4 iC; layout(location=5) in vec2 iE;
uniform mat4 uView,uProj; uniform float uPix;
void main(){
  float c=cos(iC.x),s=sin(iC.x); mat3 R=mat3(c,0,-s, 0,1,0, s,0,c);
  float z=-(uView*vec4(iP,1)).z; vec3 sz=max(iS,vec3(z*uPix));
  vec3 w=iP+R*(aP*sz); vN=R*aN; vC=vec4(iC.yzw,iE.x); vA=iE.y; vW=w; gl_Position=uProj*uView*vec4(w,1);
}`;
const VS_BOX = `#version 300 es
precision highp float; out vec3 vN; out vec4 vC; out float vA; out vec3 vW;${BOXCOMMON}`;
const FS_GBOX = `
in vec3 vN; in vec4 vC; in float vA; in vec3 vW; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){o0=vec4(clamp(vC.rgb,0.,1.),clamp(vC.a/4.,0.,1.)); o1=vec4(normalize(vN)*.5+.5,1);}`;
const FS_ABOX = `${VOL}${LIGHTING}
in vec3 vN; in vec4 vC; in float vA; in vec3 vW; out vec4 o;
void main(){
  vec3 n=normalize(vN),p=vW+vec3(0,BASE,0),alb=pow(vC.rgb,vec3(2.2)); vec4 v=vol(p+n);
  vec3 li=uSunCol*(max(dot(n,uSun),0.)*.8+.2)*smoothstep(.3,.8,v.a)+ambient(n,v.a)+v.rgb*2.2+points(p,n,.6);
  o=enc(vec4((alb*li+alb*vC.a*1.7)*vA,vA*(1.-.65*clamp(vC.a,0.,1.))));
}`;

const VS_BOLT = `#version 300 es
precision highp float; layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; uniform mat4 uView,uProj; out float s; out vec4 c;
void main(){s=aP.w;c=aC;gl_Position=uProj*uView*vec4(aP.xyz,1);}`;
const FS_BOLT = `in float s; in vec4 c; out vec4 o;
void main(){float d=abs(s),core=smoothstep(.2,.06,d),g=exp(-d*d*7.)*(1.-d*d);
  o=enc(vec4((c.rgb*g*2.2+mix(c.rgb,vec3(1),.75)*core*9.)*c.a,0));}`;

const SKY = `
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
vec3 skyLite(vec3 d){
  float day=1.-smoothstep(.2,.62,uNight),ni=smoothstep(.42,.85,uNight),dusk=clamp(1.-day-ni,0.,1.)+smoothstep(.1,.35,uNight)*day*.5;
  float h=d.y;
  vec3 zen=day*vec3(.11,.36,1.05)+dusk*vec3(.10,.10,.30)+ni*vec3(.006,.010,.032);
  vec3 hor=day*vec3(.80,1.08,1.40)+dusk*vec3(1.05,.42,.20)+ni*vec3(.030,.040,.095);
  vec3 low=day*vec3(.16,.42,.98)+dusk*vec3(.20,.10,.26)+ni*vec3(.006,.006,.020);
  vec3 c=h>0.?mix(hor,zen,pow(clamp(h*1.25,0.,1.),.55)):mix(hor,low,pow(clamp(-h*1.6,0.,1.),.6));
  vec3 sd=normalize(vec3(uSunD.x,max(uSunD.y,-.05),uSunD.z));
  float a=max(dot(d,sd),0.),vis=smoothstep(-.35,.1,uSunD.y);
  c+=vis*(vec3(1.,.55,.25)*pow(a,6.)*(.10+.5*dusk)+vec3(1.,.8,.5)*pow(a,60.)*.5);
  c+=smoothstep(-.1,.2,-uSunD.y)*vec3(.10,.14,.26)*pow(max(dot(d,-uSunD),0.),24.);
  float g=dot(c,vec3(.3,.5,.2)); c=mix(c,vec3(g)*vec3(.34,.37,.45),uStorm*.85);
  return c+uFlash*vec3(.5,.6,.9)*.6;
}
vec3 skyFull(vec3 d){
  vec3 c=skyLite(d); float ni=smoothstep(.4,.8,uNight)*(1.-uStorm*.9);
  if(ni>.01){ // stars on a cube-ish grid, plus a faint band
    vec3 q=d*150.,i=floor(q),f=fract(q)-.5; float r=h13(i+17.);
    if(r>.985){vec3 o=vec3(h13(i+3.),h13(i+5.),h13(i+9.))-.5;float tw=.65+.35*sin(uTime*(1.+r*300.-295.)+r*4e3);
      c+=ni*tw*smoothstep(.22,.0,length(f-o*.5))*mix(vec3(1.,.8,.6),vec3(.7,.85,1.),h13(i))*(r-.985)*150.;}
    float b=exp(-pow(dot(d,normalize(vec3(.5,.6,-.6)))*3.2,2.)); 
    c+=ni*b*(vec3(.05,.04,.09)*vn(d.xz*5.+d.y*4.)+vec3(.05,.02,.05)*vn(d.zy*9.));
  }
  float a=dot(d,uSunD); c+=smoothstep(.9993,.9997,a)*vec3(1.,.86,.62)*28.*(1.-uStorm);
  float m=dot(d,-uSunD); // moon with a few craters
  if(m>.998){vec3 u=normalize(cross(uSunD,vec3(0,1,.1))),w=cross(u,uSunD);vec2 mp=vec2(dot(d,u),dot(d,w))*55.;
    c=mix(c,vec3(1.5,1.6,1.8)*(.62+.38*vn(mp*2.2+3.)),smoothstep(.9988,.9990,m)*(1.-uStorm)*smoothstep(-.05,.1,-uSunD.y));}
  // soft clouds: a layer above and a sea of cloud far below, which gives the island its height
  float k=0.; vec2 q; 
  if(d.y>.03){q=d.xz/(d.y+.08)*1.3+uTime*.008;k=smoothstep(.52-.3*uStorm,.85-.15*uStorm,fbm(q))*smoothstep(.03,.25,d.y)*(.7+.3*uStorm);}
  else if(d.y<-.04){q=d.xz/(-d.y+.05)*1.7-uTime*.012;k=smoothstep(.40,.80,fbm(q+4.))*smoothstep(-.04,-.3,d.y)*.8;}
  if(k>0.){vec3 lit=uSkyCol*.8+uSunCol*.34*(.6+.4*max(a,0.));c=mix(c,lit*mix(1.,.45,uStorm),k);}
  return c;
}`;

const STEP = `
  vec3 te=(vec3(lo)+float(s)*ps-ro)*inv; bvec3 ax=te.x<te.y&&te.x<te.z?bvec3(1,0,0):te.y<te.z?bvec3(0,1,0):bvec3(0,0,1);
  float tn=ax.x?te.x:ax.y?te.y:te.z;`;
const ADV = `
  v=clamp(ivec3(floor(ro+rd*tn)),lo,lo+s-1);
  if(ax.x)v.x=rd.x>0.?lo.x+s:lo.x-1; else if(ax.y)v.y=rd.y>0.?lo.y+s:lo.y-1; else v.z=rd.z>0.?lo.z+s:lo.z-1;`;

const FS_MARCH = `${VOL}${LIGHTING}
uniform vec3 uSunD,uRo,uFwd,uRight,uUp; uniform vec2 uTan,uDep,uRes; uniform int uHi;
uniform usampler3D uVox,uOcc; uniform sampler2D uPal,uB0,uB1,uBD; uniform uvec4 uOpq;
uniform vec4 uCur; uniform vec4 uCurC; uniform int uCurS; // cursor: pos+r, colour+pulse, shape (0 none,1 sphere,2 cube,3 disc)
out vec4 o;
${SKY}
bool opq(uint m){return ((uOpq[m>>5]>>(m&31u))&1u)==1u;}
bool solid(ivec3 v){if(any(lessThan(v,ivec3(0)))||any(greaterThanEqual(v,DIM)))return false;return opq(texelFetch(uVox,v.xzy,0).r);}
uint matAt(ivec3 v){if(any(lessThan(v,ivec3(0)))||any(greaterThanEqual(v,DIM)))return 0u;return texelFetch(uVox,v.xzy,0).r;}
vec4 pal(uint m,int r){return texelFetch(uPal,ivec2(int(m),r),0);}
vec3 albedo(uint m,ivec3 v,out float em){
  vec4 a=pal(m,0),b=pal(m,1); vec3 q=vec3(v); float r=h13(q+.5),lf=vn(q.xz*.13+q.y*.21);
  em=b.a; vec3 c=mix(a.rgb,b.rgb,clamp(r*.75+lf*.5-.12,0.,1.)); if(em<.05)c=mix(vec3(dot(c,vec3(.35,.5,.15))),c,.84); return c*(.88+.24*h13(q*1.7+9.));
}
vec3 fixd(vec3 d){return mix(d,vec3(1e-6),lessThan(abs(d),vec3(1e-6)));}
float shadow(vec3 ro){
  vec3 rd=fixd(uSun),inv=1./rd,ps=step(vec3(0),rd); ivec3 v=ivec3(floor(ro));
  for(int i=0;i<120;i++){
    if(any(lessThan(v,ivec3(0)))||any(greaterThanEqual(v,DIM)))return 1.;
    uint oc=texelFetch(uOcc,(v>>2).xzy,0).r; int s=(oc&8u)==0u?16:(oc&2u)==0u?4:1;
    if(s==1&&opq(texelFetch(uVox,v.xzy,0).r))return 0.;
    ivec3 lo=v&~(s-1);${STEP}${ADV}
  }
  return 1.;
}
vec4 mirror(vec3 ro,vec3 rd){ // short reflection ray, cheap shading; a = hit
  rd=fixd(rd); vec3 inv=1./rd,ps=step(vec3(0),rd),n=vec3(0); ivec3 v=ivec3(floor(ro));
  for(int i=0;i<70;i++){
    if(any(lessThan(v,ivec3(0)))||any(greaterThanEqual(v,DIM)))break;
    uint oc=texelFetch(uOcc,(v>>2).xzy,0).r; int s=(oc&8u)==0u?16:(oc&2u)==0u?4:1;
    if(s==1){uint m=texelFetch(uVox,v.xzy,0).r; if(opq(m)){float e;vec3 a=albedo(m,v,e);vec4 l=vol(vec3(v)+.5+n*3.);
      return vec4(a*(ambient(n,l.a)+uSunCol*max(dot(n,uSun),0.)*.7*l.a+l.rgb*2.2)+a*e*1.6,1);}}
    ivec3 lo=v&~(s-1);${STEP}${ADV}
    n=ax.x?vec3(-sign(rd.x),0,0):ax.y?vec3(0,-sign(rd.y),0):vec3(0,0,-sign(rd.z));
  }
  return vec4(0);
}
float curSd(vec3 p){vec3 d=p-uCur.xyz;if(uCurS==1)return length(d)-uCur.w;if(uCurS==2){d=abs(d);return max(d.x,max(d.y,d.z))-uCur.w;}return length(d.xz)-uCur.w;}
void main(){
  vec2 nd=gl_FragCoord.xy/uRes*2.-1.; vec3 rd=fixd(normalize(uFwd+uRight*nd.x*uTan.x+uUp*nd.y*uTan.y)),ro=uRo;
  float zf=dot(rd,uFwd),dith=h12(gl_FragCoord.xy+fract(uTime)*61.);
  ivec2 px=ivec2(gl_FragCoord.xy); float bd=texelFetch(uBD,px,0).r,tb=1e9;
  if(bd<1.)tb=uDep.y/(uDep.x+bd*2.-1.)/zf;
  vec3 inv=1./rd,ps=step(vec3(0),rd),t0=(vec3(DIM)*(1.-ps)-ro)*inv,t1=(vec3(DIM)*ps-ro)*inv;
  float ta=max(t0.x,max(t0.y,t0.z)),tz=min(t1.x,min(t1.y,t1.z)),t=max(ta,0.),end=min(tz,tb);
  vec3 C=vec3(0),T=vec3(1),n=t0.x>=ta?vec3(-sign(rd.x),0,0):t0.y>=ta?vec3(0,-sign(rd.y),0):vec3(0,0,-sign(rd.z));
  bool hit=false; ivec3 v=ivec3(0); uint cur=0u,m=0u; float heat=60.,first=1e9,msh=1.; vec3 mAmb=vec3(0),mSun=vec3(0),fn=n; bool wet=false; float gs=0.; int gc=0; float wetY=0.;
  if(ta<tz&&tz>0.&&t<end){
    v=clamp(ivec3(floor(ro+rd*(t+1e-3))),ivec3(0),DIM-1);
    for(int i=0;i<340;i++){
      uint oc=texelFetch(uOcc,(v>>2).xzy,0).r; int s=(oc&4u)==0u?16:(oc&1u)==0u?4:1;
      ivec3 lo=v&~(s-1);${STEP}
      float te1=min(tn,end);
      if(s==1){
        uvec2 cell=texelFetch(uVox,v.xzy,0).rg; m=cell.r;
        if(m==0u)cur=0u;
        else if(opq(m)){hit=true;heat=float(cell.g);first=min(first,t);break;}
        else{
          vec4 k=pal(m,2); float seg=te1-t; vec3 pm=ro+rd*(t+seg*.5);
          if(k.x>1.5){ // gas and fire: soft round puffs
            vec3 dc=vec3(v)+.5-ro; float dd=length(dc-rd*dot(dc,rd)),den=k.y*smoothstep(1.05,.0,dd)*1.55*(.92+.16*dith);
            vec4 g1=pal(m,1); float e=g1.a; vec3 a=mix(pal(m,0).rgb,g1.rgb,vn(pm.xz*.35+pm.y*.3)); vec4 l=vol(pm);
            if(k.x>2.5){
              float fl=.65+.7*vn(vec2(pm.x+pm.z*1.3,pm.y*1.1-uTime*9.)); 
              C+=T*a*mix(vec3(1.,.62,.45),vec3(1.),smoothstep(.6,1.1,fl))*e*den*fl*.95; T*=1.-den*.6;
            }else{
              if((gc++&1)==0){float c4=0.;for(int j=0;j<4;j++){float jj=float(j);c4+=min(1.,float(matAt(ivec3(floor(pm+uSun*(1.2+jj*(1.8+jj*.5)+dith*1.6))))));}gs=gc==1?c4*.19:mix(gs,c4*.19,.5);}
              float oc1=k.y>.05?gs:0.;
              vec3 li=(uSkyCol*.75+uSunCol*.34*(1.-oc1*1.25))*(.25+.75*l.a)*(1.-oc1*.45)+l.rgb*2.4+points(pm,vec3(0,1,0),2.);
              C+=T*a*li*den; T*=1.-den;
            }
            cur=m;
          }else{
            float e; vec3 a=albedo(m,v,e);
            if(cur!=m){ // entering a new clear medium
              vec3 p=ro+rd*t,sn=n; vec4 l=vol(p+n*2.);
              msh=smoothstep(.0,.05,uSun.y)*shadow(p+n*.02+uSun*.01);
              mSun=uSunCol*msh; mAmb=ambient(vec3(0,1,0),l.a)+l.rgb*2.2+points(p,n,.8);
              if(k.x>.5&&n.y>.5){ // animated liquid surface
                vec2 w=p.xz; float am=.10*k.w/(1.+t*.004);
                sn=normalize(n+am*vec3(sin(w.x*.55+uTime*1.7+sin(w.y*.31+uTime)*1.4)+.6*sin(w.x*1.3-w.y*.9+uTime*2.6),0,cos(w.y*.6-uTime*1.4+sin(w.x*.27-uTime*.8)*1.4)+.6*cos(w.y*1.2+w.x*1.1-uTime*2.2)));
              }
              if(first>1e8){first=t;fn=n;}
              float cs=clamp(-dot(rd,sn),0.,1.),F=(cur==0u?.03+.97*pow(1.-cs,5.):.0)*(k.x>.5?1.:.75);
              vec3 rr=reflect(rd,sn); if(dot(rr,n)<0.)rr=reflect(rd,n);
              if(F>.004){vec3 rc=skyLite(rr)*(.15+.85*l.a); 
                if(uHi==1&&F>.02){vec4 mr=mirror(p+n*.02,rr);rc=mix(rc,mr.rgb,mr.a);}
                rc+=uSunCol*msh*(pow(max(dot(rr,uSun),0.),220.)*22.+pow(max(dot(rr,uSun),0.),28.)*.5);
                C+=T*F*rc; T*=1.-F;}
              float sa=k.z; // lit skin so clear solids and thick liquids keep their shape
              if(k.w>.9&&n.y>.5){vec2 f=p.xz-vec2(v.xz);float fo=0.; // shoreline foam
                if(solid(v+ivec3(1,0,0)))fo=max(fo,f.x); if(solid(v-ivec3(1,0,0)))fo=max(fo,1.-f.x);
                if(solid(v+ivec3(0,0,1)))fo=max(fo,f.y); if(solid(v-ivec3(0,0,1)))fo=max(fo,1.-f.y);
                fo=smoothstep(.25,1.,fo+.25*sin(uTime*2.+p.x+p.z))*.45; a=mix(a,vec3(.9),fo); sa=max(sa,fo);}
              C+=T*sa*(a*(mSun*max(dot(n,uSun),0.)+min(mAmb,vec3(e>.3?.6:2.))*(n.y*.35+.65))+a*e*(.7+.4*n.y)); T*=1.-sa;
              if(k.x>.5&&k.w>.9){wet=true;wetY=p.y;}
              cur=m;
            }
            vec3 tr=exp(-k.y*seg*(1.55-1.25*a/max(max(a.r,a.g),max(a.b,.05))));
            float dn=wet?exp(-max(wetY-pm.y,0.)*.05):1.;
            C+=T*(1.-tr)*a*((mSun*.55+min(mAmb,vec3(e>.3?.5:1.1)))*dn+e*mix(1.,.65,fract(h13(vec3(v)*1.9)*7.))); T*=tr;
          }
          if(max(T.r,max(T.g,T.b))<.015)break;
        }
      }else cur=0u;
      t=tn; if(t>=end)break;${ADV}
      n=ax.x?vec3(-sign(rd.x),0,0):ax.y?vec3(0,-sign(rd.y),0):vec3(0,0,-sign(rd.z));
      if(any(lessThan(v,ivec3(0)))||any(greaterThanEqual(v,DIM)))break;
    }
  }
  bool box=!hit&&tb<1e8&&max(T.r,max(T.g,T.b))>=.015; float td=1e9;
  if(hit||box){
    vec3 alb,p; float em=0.,ao=1.,gl=0.; vec3 emi=vec3(0);
    if(hit){
      p=ro+rd*t; td=t; alb=albedo(m,v,em); gl=pal(m,2).z; ivec3 in3=ivec3(n);
      ivec3 u=in3.x!=0?ivec3(0,1,0):ivec3(1,0,0),w=in3.z!=0?ivec3(0,1,0):ivec3(0,0,1),b=v+in3;
      vec3 fp=p-vec3(v); vec2 f=clamp(vec2(dot(fp,vec3(u)),dot(fp,vec3(w))),0.,1.);
      if(t<420.){
        float a0=float(solid(b-u)),a1=float(solid(b+u)),b0=float(solid(b-w)),b1=float(solid(b+w));
        float c00=max(a0*b0,float(solid(b-u-w))),c10=max(a1*b0,float(solid(b+u-w))),c01=max(a0*b1,float(solid(b-u+w))),c11=max(a1*b1,float(solid(b+u+w)));
        vec4 q=vec4(a0+b0+c00,a1+b0+c10,a0+b1+c01,a1+b1+c11)/3.; q=1.-q*vec4(.72);
        ao=mix(mix(q.x,q.y,f.x),mix(q.z,q.w,f.x),f.y);
      }
      vec2 eg=min(f,1.-f); float ed=min(eg.x,eg.y); alb*=1.-.13*(1.-smoothstep(.0,.09,ed))*smoothstep(130.,40.,t);
      if(em>.02){ // living surfaces: slow crust on hot liquids, pulse on the rest
        if(gl<0.){float cr=vn(p.xz*.42+vec2(uTime*.22,p.y*.5))*.6+vn(p.xz*1.1-uTime*.31+p.y)*.4;float hh=clamp((heat-140.)/100.,0.,1.);
          float k=smoothstep(.3,.75,cr);em*=mix(.10,1.,k*k)*mix(.3,1.,hh);alb=mix(alb*vec3(.75,.3,.2),alb*vec3(1.,.82,.6),k);}
        else em*=.86+.14*sin(uTime*2.+float(v.x+v.y+v.z)*.7);
        emi=alb*em*1.05;
      }
      if(heat>150.&&em<1.){float hh=(heat-150.)/105.;emi+=ember(hh)*(.75+.5*h13(vec3(v)+floor(uTime*3.)))*.9;}
      if(heat<30.)alb=mix(alb,vec3(.78,.89,1.),(1.-heat/30.)*.35+.35*step(.45,h13(vec3(v)*1.3)));
      gl=max(gl,0.);
    }else{
      vec4 g0=texelFetch(uB0,px,0); n=normalize(texelFetch(uB1,px,0).xyz*2.-1.); p=ro+rd*tb; td=tb; alb=pow(g0.rgb,vec3(2.2)); em=g0.a*4.; emi=alb*em*1.7;
      first=min(first,tb);
    }
    vec4 l=vol(p+n*2.8); float nl=max(dot(n,uSun),0.),sh=0.;
    if(nl>0.&&uSun.y>0.)sh=shadow(p+n*.02+uSun*.01);
    vec3 sun=uSunCol*nl*sh;
    if(wet){float dp=max(wetY-p.y,0.);vec2 q=p.xz*.55;float ca=sin(q.x+uTime*1.3+sin(q.y*1.4+uTime))*sin(q.y*1.2-uTime*1.1+sin(q.x*1.3));sun*=exp(-dp*.09)*(.75+1.3*pow(1.-abs(ca),5.));}
    vec3 li=sun+(ambient(n,l.a)*ao)+l.rgb*2.6*(ao*.75+.25)+points(p,n,.25)*(ao*.5+.5)+uFlash*vec3(.7,.8,1.)*(.4+max(n.y,0.))*l.a;
    vec3 c=alb*(em>.3?mix(sun*.5+.1,li,.12):li);
    if(gl>0.){vec3 r=reflect(rd,n);float F=gl*(.35+.65*pow(1.-max(dot(-rd,n),0.),4.));
      c=mix(c,(skyLite(r)*l.a+vol(p+r*7.).rgb*2.+uSunCol*sh*pow(max(dot(r,uSun),0.),40.)*3.)*mix(vec3(1),alb*1.5,.85),F);}
    C+=T*(c+emi);
  }else if(max(T.r,max(T.g,T.b))>=.015) C+=T*skyFull(rd);
  // god's cursor
  if(uCurS>0){
    float pu=.75+.25*sin(uTime*5.)+uCurC.a*.8; vec3 cc=uCurC.rgb*uCurC.rgb*1.7+uCurC.rgb*.3+.03;
    if(first<1e8){vec3 p=ro+rd*first;float w=max(.16,first*.0022),s=curSd(p),fa=uCurS==3?smoothstep(4.,2.,abs(p.y-uCur.y)):1.;
      float ln=(1.-smoothstep(w*.7,w*1.6,abs(s)))*fa; C=mix(C,cc*pu*1.7,ln*.9); C+=cc*fa*pu*(s<0.?.06+.2*exp(s*.9):0.);}
    vec3 oc=uCur.xyz-ro; float b=dot(oc,rd);
    if(uCurS==1&&b>0.){float q=length(oc-rd*b),e=q/uCur.w; float vis=b<first+uCur.w?1.:.25;
      C+=cc*vis*(smoothstep(max(.05,b*.0022/uCur.w)*1.6,0.,abs(e-1.))*.9+(e<1.?pow(e,7.)*.22:0.))*pu;}
    else if(uCurS==2){vec3 a=(uCur.xyz-uCur.w-ro)*inv,c=(uCur.xyz+uCur.w-ro)*inv,lo=min(a,c),hi=max(a,c);float x=max(lo.x,max(lo.y,lo.z)),y=min(hi.x,min(hi.y,hi.z));
      if(x<y&&y>0.)for(int i=0;i<2;i++){float tt=i==0?x:y;if(tt<0.)continue;vec3 d=uCur.w-abs(ro+rd*tt-uCur.xyz);float md=d.x+d.y+d.z-min(d.x,min(d.y,d.z))-max(d.x,max(d.y,d.z));
        C+=cc*pu*(tt<first+.05?1.:.22)*(1.-smoothstep(.5,1.4,md/max(.14,tt*.002)))*1.1;}}
  }
  o=enc(vec4(max(C,0.),1));
  if(td<1e8){float zv=-td*zf;gl_FragDepth=clamp((uDep.x*zv+uDep.y)/-zv*.5+.5,0.,1.);}else gl_FragDepth=1.;
}`;

const FS_DOWN = `uniform sampler2D uT; uniform vec2 uPx; uniform float uFirst; in vec2 uv; out vec4 o;
vec3 s(vec2 d){vec3 c=dec(textureLod(uT,uv+d*uPx,0.).rgb); if(uFirst>.5){float l=max(c.r,max(c.g,c.b));c*=smoothstep(.75,2.2,l)/(1.+l*.06);} return c;}
void main(){vec3 c=s(vec2(0))*.25+(s(vec2(-1))+s(vec2(1))+s(vec2(1,-1))+s(vec2(-1,1)))*.125+(s(vec2(2,0))+s(vec2(-2,0))+s(vec2(0,2))+s(vec2(0,-2)))*.0625;o=enc(vec4(c,1));}`;
const FS_UP = `uniform sampler2D uT,uB; uniform vec2 uPx; in vec2 uv; out vec4 o;
vec3 s(vec2 d){return dec(textureLod(uT,uv+d*uPx,0.).rgb);}
void main(){vec3 c=s(vec2(0))*.25+(s(vec2(1,0))+s(vec2(-1,0))+s(vec2(0,1))+s(vec2(0,-1)))*.125+(s(vec2(1))+s(vec2(-1))+s(vec2(1,-1))+s(vec2(-1,1)))*.0625;
o=enc(vec4(c*.85+dec(textureLod(uB,uv,0.).rgb),1));}`;

const FS_COMP = `uniform sampler2D uT,uB; uniform vec4 uHole; uniform vec2 uHoleB; uniform float uAsp,uTime,uFlash,uExp; in vec2 uv; out vec4 o;
vec3 aces(vec3 x){ // Hill's fit of the ACES curve
  x=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*x;
  x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081);
  return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*x,0.,1.);}
void main(){
  vec2 q=uv; vec3 add=vec3(0); float dark=1.;
  if(uHole.z>0.){ // x,y centre, z radius (screen heights), w strength
    vec2 d=(uv-uHole.xy)*vec2(uAsp,1); float r=length(d)/uHole.z,k=uHole.w;
    float bend=k*.95/(r*r+.12)*smoothstep(7.,1.2,r),sw=k*.55*exp(-r*.9); vec2 e=d*(1.-bend); float cs=cos(sw),sn=sin(sw); e=mat2(cs,sn,-sn,cs)*e;
    q=uHole.xy+e/vec2(uAsp,1); q=1.-abs(1.-abs(q)); // mirror at the screen edge
    dark=smoothstep(.93,1.06,r);
    float an=atan(d.y,d.x),ti=max(uHoleB.x,.12);
    add+=vec3(1.,.72,.42)*k*(exp(-pow((r-1.10)*17.,2.))*5.5+exp(-max(r-1.05,0.)*3.2)*.55*step(1.,r));
    vec2 f=vec2(d.x,d.y/ti)/uHole.z; float fr=length(f),fa=atan(f.y,f.x); // tilted accretion disc
    float st=vn(vec2(fr*9.,fa*3.+uTime*3.5/fr))*.6+vn(vec2(fr*23.,fa*5.+uTime*5./fr))*.4;
    float band=smoothstep(1.25,1.5,fr)*smoothstep(3.1,1.6,fr); bool front=uHoleB.y*d.y<0.; band*=front?1.:dark;
    add+=k*band*(.25+1.3*st)*mix(vec3(1.,.36,.10),vec3(1.,.88,.7),smoothstep(2.4,1.3,fr))*3.*(1.+.55*sin(an+3.14159));
    if(front)dark=dark*(1.-band*.6);
  }
  vec3 c=dec(textureLod(uT,q,0.).rgb)*dark+add+dec(textureLod(uB,q,0.).rgb)*.11*dark;
  c+=uFlash*uFlash*vec3(.75,.85,1.)*2.2;
  vec2 w=uv-.5; c*=1.-dot(w,w)*.62;
  c=aces(c*uExp); float g=dot(c,vec3(.3,.59,.11)); c=mix(vec3(g),c,1.05);
  c=pow(clamp(c,0.,1.),vec3(1./2.2));
  c+=(h12(gl_FragCoord.xy+fract(uTime)*37.)+h12(gl_FragCoord.xy*1.3+fract(uTime)*91.)-1.)/255.;
  o=vec4(c,dot(c,vec3(.299,.587,.114)));
}`;

const FS_FXAA = `uniform sampler2D uT; uniform vec2 uPx; uniform float uTime; in vec2 uv; out vec4 o;
void main(){
  vec4 M=textureLod(uT,uv,0.); float a=textureLod(uT,uv+vec2(-.5,-.5)*uPx,0.).a,b=textureLod(uT,uv+vec2(.5,-.5)*uPx,0.).a,c=textureLod(uT,uv+vec2(-.5,.5)*uPx,0.).a,d=textureLod(uT,uv+vec2(.5,.5)*uPx,0.).a;
  float lo=min(M.a,min(min(a,b),min(c,d))),hi=max(M.a,max(max(a,b),max(c,d))); vec3 r=M.rgb;
  if(hi-lo>max(.04,hi*.10)){
    vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d)); float rd=max((a+b+c+d)*.03125,.0078);
    g=clamp(g/(min(abs(g.x),abs(g.y))+rd),-6.,6.)*uPx;
    vec3 A=.5*(textureLod(uT,uv-g*.1667,0.).rgb+textureLod(uT,uv+g*.1667,0.).rgb);
    vec3 B=A*.5+.25*(textureLod(uT,uv-g*.5,0.).rgb+textureLod(uT,uv+g*.5,0.).rgb); float l=dot(B,vec3(.299,.587,.114));
    r=l<lo||l>hi?A:B;
  }else{ // flat or textured area: a touch of sharpening, helps when upscaled
    vec3 bl=.25*(textureLod(uT,uv+vec2(1,0)*uPx,0.).rgb+textureLod(uT,uv-vec2(1,0)*uPx,0.).rgb+textureLod(uT,uv+vec2(0,1)*uPx,0.).rgb+textureLod(uT,uv-vec2(0,1)*uPx,0.).rgb);
    r+=clamp((r-bl)*.25,-.03,.03);
  }
  o=vec4(r+(h12(gl_FragCoord.xy+fract(uTime)*53.)-.5)/255.,1);
}`;

// ---------------------------------------------------------------- material tables (shared by CPU and GPU)
const lin = v => Math.pow(v / 255, 2.2);
const isGas = m => m.p === 'gas' || m.p === 'fire';
const OPQ = new Uint8Array(256), EMI = new Float32Array(256 * 3), HASE = new Uint8Array(256), GLOWS = new Uint8Array(256), GAS = new Uint8Array(256);
const PAL = new Float32Array(256 * 3 * 4), OPQBITS = new Uint32Array(4);
const GLOSS = { iron: .35, gold: .5, golddust: .3, mercury: .8, obsidian: .45, marble: .12, molteniron: 0, tesla: .3, fan: .25, drain: .3, sodium: .2, wax: .08, brick: 0 };
const WATERY = { water: 1, saltwater: 1, holywater: 1, liquidnitrogen: .8, acid: .6, nitro: .5, oil: .35, blood: .4, slime: .3, honey: .15, moltenglass: .1 };
for (const m of MATS) {
  const i = m.id, op = m.a >= 1 && !isGas(m);
  OPQ[i] = op ? 1 : 0; GAS[i] = isGas(m) ? 1 : 0;
  if (op && i < 128) OPQBITS[i >> 5] |= 1 << (i & 31);
  GLOWS[i] = i && !isGas(m) && !m.e ? 1 : 0;
  for (let k = 0; k < 3; k++) {
    PAL[i * 4 + k] = lin(m.col[k]); PAL[1024 + i * 4 + k] = lin(m.col2[k]);
    EMI[i * 3 + k] = (m.e < 1 ? m.e * m.e : m.e) * (lin(m.col[k]) + lin(m.col2[k])) * .5;
  }
  HASE[i] = m.e > .05 ? 1 : 0;
  PAL[i * 4 + 3] = m.a; PAL[1024 + i * 4 + 3] = m.e;
  const kind = m.p === 'fire' ? 3 : m.p === 'gas' ? 2 : m.p === 'liquid' ? 1 : 0;
  const od = -Math.log(1 - Math.min(m.a, .97));
  const sigma = kind > 1 ? m.a : kind === 1 ? od * .42 : od * (m.k === 'glass' ? .35 : .5);
  // z: gloss for opaque (negative marks churning hot liquids), lit-skin amount for translucent
  const z = op ? (kind === 1 && m.e > 1 ? -1 : GLOSS[m.k] || 0) : kind > 1 ? 0 : kind === 1 ? m.a * m.a * m.a * .8 : m.a * .5 + .04;
  PAL.set([kind, sigma, z, WATERY[m.k] || 0], 2048 + i * 4);
}

// The rock keel below the grid
function makeKeel() {
  const a = new Uint8Array(W * D * BASE * 2), R = (x, y, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
  const n2 = (x, y, s) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); return (R(i, j, s) * (1 - u) + R(i + 1, j, s) * u) * (1 - v) + (R(i, j + 1, s) * (1 - u) + R(i + 1, j + 1, s) * u) * v; };
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const e = Math.min(x, z, W - 1 - x, D - 1 - z) / (W / 2), k = Math.pow(Math.min(1, e * 1.25), .62);
    const f = n2(x / 23, z / 23, 1) * .55 + n2(x / 10, z / 10, 2) * .3 + n2(x / 4, z / 4, 3) * .15;
    const spike = Math.pow(n2(x / 6.5, z / 6.5, 5), 5) * 12;
    const h = Math.min(BASE, Math.max(2, Math.round(2 + n2(x / 7, z / 7, 7) * 4 + 25 * k * (f * 1.15 + .12) + spike * Math.min(1, e * 6)))), cr = n2(x / 9, z / 9, 11) > .77;
    for (let j = 0; j < h; j++) {
      const y = BASE - 1 - j, o = 2 * (x + W * (z + D * y)), st = j + n2(x / 14, z / 14, 9) * 5;
      a[o] = cr && j > h - 3 && h > 7 ? MID.crystal : st < 3.5 ? MID.stone : st < 5 ? MID.gravel : st > 9 && st < 10.5 ? MID.stone : R(x, z + y * 57, 4) > .994 ? MID.gold : MID.basalt;
      a[o + 1] = 60;
    }
  }
  return a;
}

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v, mix = (a, b, t) => a + (b - a) * t, sstep = (a, b, v) => { v = clamp01((v - a) / (b - a)); return v * v * (3 - 2 * v); };

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL 2 is not available.');
    this.quality = 1; this.w = this.h = 0; this.lost = false; this.mirror = null;
    this.occ = new Uint8Array(LW * LD * LH); this.seed = new Uint8Array(AW * AH * 4);
    this.keel = makeKeel();
    this.block = new Uint8Array(CHUNK_BYTES);
    for (let cy = 0; cy < BASE / CS; cy++) for (let cz = 0; cz < CD; cz++) for (let cx = 0; cx < CW; cx++) this._scan(this.keel, 2 * (cx * CS + W * (cz * CS + D * cy * CS)), W * 2, W * D * 2, cx, cy, cz);
    this.rows = [new Float32Array(BOX * 1024), new Float32Array(BOX * 1024)]; this.boltData = new Float32Array(8 * 6 * 64);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; console.warn('WebGL context lost, waiting for it to return'); });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this._init(); if (this.mirror) this._uploadAll(this.mirror); this.dirtyRT = true; });
    this._init();
    this.resize(canvas.clientWidth || 640, canvas.clientHeight || 360, 1);
  }

  // ------------------------------------------------------------ setup
  _program(name, vs, fs) {
    const gl = this.gl, mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); s._src = src; return s;
    };
    const v = mk(gl.VERTEX_SHADER, vs), f = mk(gl.FRAGMENT_SHADER, fs), p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      for (const s of [v, f]) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) || '', lines = s._src.split('\n');
        const ctx = [...log.matchAll(/(?:ERROR|WARNING)?:?\s*\d+:(\d+)/g)].slice(0, 5).map(m => `  ${m[1]}: ${(lines[m[1] - 1] || '').slice(0, 220)}`).join('\n');
        console.error(`GODBOX shader "${name}" (${s === v ? 'vertex' : 'fragment'}) failed:\n${log}\n${ctx}`);
      }
      console.error(`GODBOX program "${name}" failed to link: ${gl.getProgramInfoLog(p)}`);
    }
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i), k = a.name.replace('[0]', ''); u[k] = { l: gl.getUniformLocation(p, a.name), t: a.type }; }
    return { p, u };
  }
  _use(pr, vals) {
    const gl = this.gl; gl.useProgram(pr.p); let unit = 0;
    for (const k in vals) {
      const u = pr.u[k]; if (!u) continue; const v = vals[k];
      switch (u.t) {
        case gl.FLOAT: gl.uniform1f(u.l, v); break;
        case gl.INT: gl.uniform1i(u.l, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.l, v); break;
        case gl.UNSIGNED_INT_VEC4: gl.uniform4uiv(u.l, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.l, false, v); break;
        default: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(u.t === gl.UNSIGNED_INT_SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, v); gl.uniform1i(u.l, unit++);
      }
    }
  }
  _tex2(ifmt, w, h, fmt, type, filter, data = null) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  _tex3(ifmt, w, h, d) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t); gl.texStorage3D(gl.TEXTURE_3D, 1, ifmt, w, h, d);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    return t;
  }
  _hdrTex(w, h) { const gl = this.gl; return this.fallback ? this._tex2(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR) : this._tex2(gl.RGBA16F, w, h, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR); }
  _fbo(colors, depth) {
    const gl = this.gl, f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    colors.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return f;
  }

  _init() {
    const gl = this.gl;
    this.fallback = !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float');
    if (typeof location !== 'undefined' && /[?&]rgba8\b/.test(location.search)) this.fallback = true;
    const hd = HEAD(this.fallback);
    this.pMarch = this._program('raymarch', VS_FULL, hd + FS_MARCH);
    this.pProp = this._program('light', VS_FULL, hd + FS_PROP);
    this.pGBox = this._program('boxes', VS_BOX, hd + FS_GBOX);
    this.pABox = this._program('alpha boxes', VS_BOX, hd + FS_ABOX);
    this.pBolt = this._program('bolt', VS_BOLT, hd + FS_BOLT);
    this.pDown = this._program('bloom down', VS_FULL, hd + FS_DOWN);
    this.pUp = this._program('bloom up', VS_FULL, hd + FS_UP);
    this.pComp = this._program('composite', VS_FULL, hd + FS_COMP);
    this.pFxaa = this._program('fxaa', VS_FULL, hd + FS_FXAA);

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.tVox = this._tex3(gl.RG8UI, W, D, TH);
    // storage is zero-initialised by WebGL, so only the keel needs sending
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, W, D, BASE, gl.RG_INTEGER, gl.UNSIGNED_BYTE, this.keel);
    this.tOcc = this._tex3(gl.R8UI, LW, LD, LH);
    this.tPal = this._tex2(gl.RGBA32F, 256, 3, gl.RGBA, gl.FLOAT, gl.NEAREST, PAL);
    this.tSeed = this._tex2(gl.RGBA8, AW, AH, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, this.seed);
    this.occDirty = true; this.settle = 90;
    this.vol = [0, 1].map(() => { const t = this._hdrTex(AW, AH), f = this._fbo([t]); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f }; });

    this.vaoNone = gl.createVertexArray();
    // unit cube, counter-clockwise from outside
    const cube = [];
    for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) {
      const n = [0, 0, 0]; n[ax] = s; const u = (ax + 1) % 3, w = (ax + 2) % 3;
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = [0, 0, 0]; p[ax] = s * .5; p[u] = a * .5 * s; p[w] = b * .5; return p; });
      for (const i of [0, 1, 2, 0, 2, 3]) cube.push(...q[i], ...n);
    }
    this.bCube = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bCube); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cube), gl.STATIC_DRAW);
    this.boxVao = [0, 1].map(() => {
      const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bCube);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      [[2, 3, 0], [3, 3, 12], [4, 4, 24], [5, 2, 40]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, BOX * 4, o); gl.vertexAttribDivisor(l, 1); });
      return { vao, buf };
    });
    this.bBolt = gl.createBuffer(); this.vaoBolt = gl.createVertexArray(); gl.bindVertexArray(this.vaoBolt); gl.bindBuffer(gl.ARRAY_BUFFER, this.bBolt);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);
    this.rt = null; this.dirtyRT = true;
  }

  resize(cssW, cssH, dpr = 1) {
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h; this.dirtyRT = true;
  }
  setQuality(q) { q = Math.max(.35, Math.min(1, +q || 1)); if (q !== this.quality) { this.quality = q; this.dirtyRT = true; } }

  _targets() {
    const gl = this.gl; this.dirtyRT = false;
    if (this.canvas.width !== this.w) this.canvas.width = this.w;
    if (this.canvas.height !== this.h) this.canvas.height = this.h;
    const w = Math.max(2, Math.round(this.w * this.quality)), h = Math.max(2, Math.round(this.h * this.quality));
    if (this.rt) { if (this.rt.w === w && this.rt.h === h) return; for (const t of this.rt.tex) gl.deleteTexture(t); for (const f of this.rt.fb) gl.deleteFramebuffer(f); }
    const tex = [], fb = [], T = t => (tex.push(t), t), F = f => (fb.push(f), f);
    const dep = () => T(this._tex2(gl.DEPTH_COMPONENT24, w, h, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST));
    const g0 = T(this._tex2(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST)), g1 = T(this._tex2(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST)), gd = dep();
    const c = T(this._hdrTex(w, h)), cd = dep(), ldr = T(this._tex2(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR));
    const rt = { w, h, tex, fb, g0, g1, gd, gf: F(this._fbo([g0, g1], gd)), c, cd, cf: F(this._fbo([c], cd)), ldr, lf: F(this._fbo([ldr])), down: [], up: [] };
    // bloom works from a fixed-ish size so its reach does not change with quality
    let bw = Math.min(w, Math.round(this.w * 540 / Math.max(540, this.h))), bh = Math.min(h, Math.round(this.h * 540 / Math.max(540, this.h)));
    for (let i = 0; i < BLOOM; i++) {
      bw = Math.max(1, i ? bw >> 1 : bw); bh = Math.max(1, i ? bh >> 1 : bh);
      const a = T(this._hdrTex(bw, bh)); rt.down.push({ t: a, f: F(this._fbo([a])), w: bw, h: bh });
      if (i < BLOOM - 1) { const b = T(this._hdrTex(bw, bh)); rt.up.push({ t: b, f: F(this._fbo([b])), w: bw, h: bh }); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.cf);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER); if (st !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) console.error('GODBOX framebuffer incomplete: 0x' + st.toString(16));
    this.rt = rt;
  }

  // ------------------------------------------------------------ voxel data
  // Recompute occupancy flags and light seeds of one chunk. cy counts from the bottom of the keel.
  _scan(src, off, sz, sy, cx, cy, cz) {
    const occ = this.occ, seed = this.seed; let any = 0;
    const n = CS / LC, bx = cx * n, by = cy * n, bz = cz * n;
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
      let f = 0, f0 = 0, op = 0, r = 0, g = 0, b = 0;
      const o0 = off + 2 * i * LC + k * LC * sz + j * LC * sy;
      for (let y = 0; y < LC; y++) for (let z = 0; z < LC; z++) {
        let o = o0 + y * sy + z * sz;
        if (!(src[o] | src[o + 2] | src[o + 4] | src[o + 6])) continue;
        for (let x = 0; x < LC; x++, o += 2) {
          const m = src[o]; if (!m) continue;
          f = 1; if (OPQ[m]) { op++; f0 = 2; }
          if (HASE[m]) { if (!OPQ[m] && !GAS[m]) op++; r += EMI[m * 3]; g += EMI[m * 3 + 1]; b += EMI[m * 3 + 2]; }
          else { const h = src[o + 1]; if (h > 165 && GLOWS[m]) { const q = (h - 165) / 90; r += q * .9; g += q * q * .34; b += q * q * q * .1; } }
        }
      }
      f |= f0; any |= f;
      occ[bx + i + LW * (bz + k + LD * (by + j))] = f;
      const l = by + j, s = 4 * ((l % TX) * LW + bx + i + AW * (((l / TX) | 0) * LD + bz + k));
      const e = Math.max(r, g, b);
      if (e > 0) { const q = .5 / (1 + e * .085); seed[s] = 255 * Math.sqrt(Math.min(1, r * q / 8)); seed[s + 1] = 255 * Math.sqrt(Math.min(1, g * q / 8)); seed[s + 2] = 255 * Math.sqrt(Math.min(1, b * q / 8)); }
      else seed[s] = seed[s + 1] = seed[s + 2] = 0;
      seed[s + 3] = op * 3.98;
    }
    const add = (any & 1 ? 4 : 0) | (any & 2 ? 8 : 0);
    if (add) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) { const o = bx + LW * (bz + k + LD * (by + j)); for (let i = 0; i < n; i++) occ[o + i] |= add; }
    this.occDirty = true;
  }
  _uploadAll(mirror) {
    const gl = this.gl;
    for (let c = 0; c < CN; c++) { const cx = c % CW, cz = ((c / CW) | 0) % CD, cy = (c / (CW * CD)) | 0; this._scan(mirror, 2 * CS * (cx + W * (cz + D * cy)), W * 2, W * D * 2, cx, cy + BASE / CS, cz); }
    if (this.lost) return;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.tVox);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, BASE, W, D, H, gl.RG_INTEGER, gl.UNSIGNED_BYTE, mirror);
    this.settle = Math.max(this.settle, 40);
  }
  uploadChunks(ids, chunks, mirror) {
    const gl = this.gl; if (mirror) this.mirror = mirror;
    if (mirror && ids.length > 260) return this._uploadAll(mirror);
    if (!this.lost) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.tVox); }
    for (let i = 0; i < ids.length; i++) {
      const c = ids[i], cx = c % CW, cz = ((c / CW) | 0) % CD, cy = (c / (CW * CD)) | 0, off = i * CHUNK_BYTES;
      this._scan(chunks, off, CS * 2, CS * CS * 2, cx, cy + BASE / CS, cz);
      if (!this.lost) gl.texSubImage3D(gl.TEXTURE_3D, 0, cx * CS, cz * CS, BASE + cy * CS, CS, CS, CS, gl.RG_INTEGER, gl.UNSIGNED_BYTE, chunks, off);
    }
  }

  // ------------------------------------------------------------ frame
  _env(s) {
    const n = clamp01(s.night || 0), st = clamp01(s.storm || 0), a = n * Math.PI, fl = s.flash || 0;
    let sy = Math.cos(a) * .82; const hr = Math.sqrt(Math.max(.05, 1 - sy * sy)), sd = [-.62 * hr, sy, .78 * hr]; // the sun swings over and under the island
    const l = Math.hypot(...sd); sd[0] /= l; sd[1] /= l; sd[2] /= l;
    const day = sd[1] > 0, dir = day ? sd : sd.map(v => -v), el = Math.abs(sd[1]), up = sstep(.0, .16, el), k = up * (1 - .78 * st);
    const warm = 1 - sstep(.05, .5, el);
    const col = day ? [3.3 * k, mix(2.95, 1.55, warm) * k, mix(2.45, .62, warm) * k] : [.27 * k, .39 * k, .68 * k];
    const d = 1 - sstep(.2, .62, n), ni = sstep(.42, .85, n), du = clamp01(1 - d - ni);
    const m3 = (p, q, r) => [0, 1, 2].map(i => (p[i] * d + q[i] * du + r[i] * ni) * (1 - .45 * st) + fl * [.55, .65, .9][i]);
    return { uSunD: sd, uSun: dir, uSunCol: col, uSkyCol: m3([.72, .88, 1.12], [.42, .32, .44], [.030, .043, .095]), uGndCol: m3([.46, .44, .46], [.20, .13, .14], [.012, .013, .026]), uNight: n, uStorm: st, uFlash: fl, uTime: s.time % 3600, uExp: .82 + .5 * ni };
  }
  _partition(s) {
    const cnt = [0, 0], need = ((s.nboxes | 0) + (s.nfx | 0)) * BOX;
    for (let i = 0; i < 2; i++) if (this.rows[i].length < need) this.rows[i] = new Float32Array(need * 1.5 | 0);
    for (const [src, n] of [[s.boxes, s.nboxes | 0], [s.fx, s.nfx | 0]]) if (src) for (let i = 0, o = 0; i < n; i++, o += BOX) {
      const al = src[o + 11]; if (!(al > .004)) continue;
      const k = al < .995 ? 1 : 0, dst = this.rows[k]; let q = cnt[k]++ * BOX;
      for (let j = 0; j < BOX; j++) dst[q++] = src[o + j];
    }
    return cnt;
  }
  _boxes(k, n) {
    const gl = this.gl, b = this.boxVao[k]; gl.bindVertexArray(b.vao); gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.rows[k].subarray(0, n * BOX), gl.STREAM_DRAW); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, n);
  }
  _bolts(bolts, cam) {
    let n = 0; const P = cam.pos, pix = 2 / cam.proj[5] / this.rt.h; let a = this.boltData;
    for (const b of bolts) {
      const p = b.pts, m = (p.length / 3) | 0; if (m < 2 || !(b.a > 0)) continue;
      if (a.length < n + (m - 1) * 48) { const na = new Float32Array((n + (m - 1) * 48) * 2); na.set(a); a = this.boltData = na; }
      let L = null;
      for (let i = 0; i < m; i++) {
        const i0 = Math.max(0, i - 1) * 3, i1 = Math.min(m - 1, i + 1) * 3, o = i * 3;
        const dx = p[i1] - p[i0], dy = p[i1 + 1] - p[i0 + 1], dz = p[i1 + 2] - p[i0 + 2], vx = p[o] - P[0], vy = p[o + 1] - P[1], vz = p[o + 2] - P[2];
        let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx; const l = Math.hypot(sx, sy, sz) || 1;
        const w = Math.max((b.width || .5) * 2.6, Math.hypot(vx, vy, vz) * pix * 5) / l; sx *= w; sy *= w; sz *= w;
        const R = [p[o] + sx, p[o + 1] + sy, p[o + 2] + sz, 1, p[o] - sx, p[o + 1] - sy, p[o + 2] - sz, -1];
        if (L) for (const [q, k] of [[L, 0], [L, 4], [R, 0], [R, 0], [L, 4], [R, 4]]) { a[n++] = q[k]; a[n++] = q[k + 1]; a[n++] = q[k + 2]; a[n++] = q[k + 3]; a[n++] = b.r; a[n++] = b.g; a[n++] = b.b; a[n++] = b.a; }
        L = R;
      }
    }
    return n / 8;
  }

  render(cam, scene) {
    const gl = this.gl; if (this.lost || gl.isContextLost()) return;
    if (this.dirtyRT) this._targets();
    const rt = this.rt, env = this._env(scene), full = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.bindVertexArray(this.vaoNone);
    if (this.occDirty) {
      this.occDirty = false; gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, this.tOcc); gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, LW, LD, LH, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.occ);
      gl.bindTexture(gl.TEXTURE_2D, this.tSeed); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, AW, AH, gl.RGBA, gl.UNSIGNED_BYTE, this.seed);
    }
    // light propagation: a few relaxation steps a frame, many right after a world loads
    gl.viewport(0, 0, AW, AH);
    let it = 5; if (this.settle > 0) { it = 24; this.settle -= 24; }
    for (let i = 0; i < it; i++) { const [a, b] = this.vol; gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); this._use(this.pProp, { uPrev: a.t, uSeed: this.tSeed }); full(); this.vol = [b, a]; }
    const vol = this.vol[0].t;

    // opaque boxes
    const [nO, nA] = this._partition(scene), pr = cam.proj, xf = { uView: cam.view, uProj: pr, uPix: 1.1 / pr[5] / rt.h * 2 };
    gl.viewport(0, 0, rt.w, rt.h); gl.bindFramebuffer(gl.FRAMEBUFFER, rt.gf); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (nO) { gl.enable(gl.CULL_FACE); this._use(this.pGBox, xf); this._boxes(0, nO); gl.disable(gl.CULL_FACE); }

    // raymarch
    gl.bindVertexArray(this.vaoNone); gl.bindFramebuffer(gl.FRAMEBUFFER, rt.cf); gl.depthFunc(gl.ALWAYS);
    const lp = this._lp || (this._lp = new Float32Array(MAXL * 4)), lc = this._lc || (this._lc = new Float32Array(MAXL * 3)), ls = scene.lights || [], nl = Math.min(MAXL, ls.length);
    for (let i = 0; i < nl; i++) { const q = ls[i]; lp.set([q.x, q.y + BASE, q.z, Math.max(.01, q.radius)], i * 4); lc.set([q.r, q.g, q.b], i * 3); }
    const lights = { uLP: lp, uLC: lc, uNL: nl }, cu = scene.cursor, v = cam.view, cc = cu && (cu.color || [1, .8, .45]);
    this._use(this.pMarch, {
      ...env, ...lights, uVox: this.tVox, uOcc: this.tOcc, uPal: this.tPal, uVol: vol, uB0: rt.g0, uB1: rt.g1, uBD: rt.gd, uOpq: OPQBITS,
      uRo: [cam.pos[0], cam.pos[1] + BASE, cam.pos[2]], uRight: [v[0], v[4], v[8]], uUp: [v[1], v[5], v[9]], uFwd: [-v[2], -v[6], -v[10]],
      uTan: [1 / pr[0], 1 / pr[5]], uDep: [pr[10], pr[14]], uRes: [rt.w, rt.h], uHi: this.quality >= .6 ? 1 : 0,
      uCurS: cu ? (cu.shape === 'cube' ? 2 : cu.shape === 'disc' ? 3 : 1) : 0, uCur: cu ? [cu.x, cu.y + BASE, cu.z, Math.max(.4, cu.r)] : [0, 0, 0, 1], uCurC: cu ? [cc[0], cc[1], cc[2], cu.pulse || 0] : [0, 0, 0, 0],
    });
    full();

    // see-through boxes and bolts, premultiplied
    gl.depthFunc(gl.LEQUAL); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    if (nA) { gl.enable(gl.CULL_FACE); this._use(this.pABox, { ...env, ...lights, ...xf, uVol: vol }); this._boxes(1, nA); gl.disable(gl.CULL_FACE); }
    const nb = scene.bolts && scene.bolts.length ? this._bolts(scene.bolts, cam) : 0;
    if (nb) { gl.bindVertexArray(this.vaoBolt); gl.bindBuffer(gl.ARRAY_BUFFER, this.bBolt); gl.bufferData(gl.ARRAY_BUFFER, this.boltData.subarray(0, nb * 8), gl.STREAM_DRAW); this._use(this.pBolt, xf); gl.drawArrays(gl.TRIANGLES, 0, nb); }
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.bindVertexArray(this.vaoNone);

    // bloom
    let src = rt.c, sw = rt.w, sh = rt.h;
    rt.down.forEach((d, i) => { gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); this._use(this.pDown, { uT: src, uPx: [1 / sw, 1 / sh], uFirst: i ? 0 : 1 }); full(); src = d.t; sw = d.w; sh = d.h; });
    for (let i = BLOOM - 2; i >= 0; i--) { const u = rt.up[i]; gl.bindFramebuffer(gl.FRAMEBUFFER, u.f); gl.viewport(0, 0, u.w, u.h); this._use(this.pUp, { uT: src, uB: rt.down[i].t, uPx: [1 / sw, 1 / sh] }); full(); src = u.t; sw = u.w; sh = u.h; }

    // tone map and lens, then antialias + upscale to the canvas
    let hole = [0, 0, 0, 0], hb = [.3, 1]; const ds = scene.distort;
    if (ds) {
      const e = i => v[i] * ds.x + v[i + 4] * ds.y + v[i + 8] * ds.z + v[i + 12], z = -e(2);
      if (z > 1) { hole = [e(0) * pr[0] / z * .5 + .5, e(1) * pr[5] / z * .5 + .5, Math.max(.004, ds.r * pr[5] / z * .5), clamp01(ds.strength ?? 1)]; hb = [Math.abs(cam.fwd[1]), cam.fwd[1] <= 0 ? 1 : -1]; }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.lf); gl.viewport(0, 0, rt.w, rt.h);
    this._use(this.pComp, { uT: rt.c, uB: src, uHole: hole, uHoleB: hb, uAsp: rt.w / rt.h, uTime: env.uTime, uFlash: env.uFlash, uExp: env.uExp }); full();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h);
    this._use(this.pFxaa, { uT: rt.ldr, uPx: [1 / rt.w, 1 / rt.h], uTime: env.uTime }); full();
  }
}
