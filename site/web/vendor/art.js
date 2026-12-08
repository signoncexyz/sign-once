var Q=[[[1,0],[2,0],[0,1],[1,1],[2,1],[3,1],[1,2],[2,2]],[[0,0],[1,0],[1,1],[2,1],[2,2]],[[0,1],[1,0],[1,1],[2,0]],[[0,0],[1,1]],[[3,0],[4,0],[1,1],[2,1],[3,1],[4,1],[0,2],[1,2],[2,2],[3,2],[0,3],[1,3]]],I=["#ff5a1f","#ff5a1f","#f6c48e","#b8280a","#fff1e2"],v=(t,e)=>t+Math.random()*(e-t);function _(t,e,a){return{x:a?v(-t*.1,t):v(-12,t*.7),y:a?v(0,e):v(-14,e*.5),vx:v(5,17),vy:v(5,15),p:v(0,6.28),f:v(1.2,3),c:I[Math.random()*I.length|0],big:Math.random()<.45}}function P(t,e,a){let o=Math.sin(a*e.f+e.p),s=Q[e.near?o>.1?4:o>-.5?0:1:e.big?o>.3?0:o>-.4?1:2:o>0?2:3],n=Math.round(e.x+o*3),m=Math.round(e.y);t.fillStyle=e.c;for(let[g,d]of s)t.fillRect(n+g,m+d,1,1)}function N(t,e,a){let o=window.devicePixelRatio||1,s=Math.max(2,Math.round(2*Math.min(o,1.5))),n=Math.ceil(e*o/s),m=Math.ceil(a*o/s);return(t.width!==n||t.height!==m)&&(t.width=n,t.height=m),t.style.width=n*s/o+"px",t.style.height=m*s/o+"px",[n,m]}var V=matchMedia("(prefers-reduced-motion: reduce)").matches,Z=!V&&matchMedia("(pointer: fine)").matches&&innerWidth>900&&(navigator.hardwareConcurrency||8)>4&&!navigator.connection?.saveData;if(!V&&"IntersectionObserver"in window){let t=new IntersectionObserver(e=>{for(let a of e){if(!a.isIntersecting)continue;t.unobserve(a.target);let o=a.target,s=o.querySelector("img"),n=()=>{o.classList.add("in"),setTimeout(()=>o.classList.remove("wipe","in"),900)};s&&!s.complete?(s.addEventListener("load",n,{once:!0}),s.addEventListener("error",n,{once:!0})):requestAnimationFrame(n)}},{threshold:.12});for(let e of document.querySelectorAll(".art"))e.getBoundingClientRect().top<innerHeight*.9||(e.classList.add("wipe"),t.observe(e))}var q=new Set,D=0,U=0;function K(t){if(D=0,document.hidden)return;let e=!1,a=t-U>=32,o=Math.min(.06,(t-U)/1e3);for(let s of q)s.visible()&&(e=!0,a&&s.draw(t/1e3,o));a&&(U=t),e&&(D=requestAnimationFrame(K))}var A=()=>{!D&&!document.hidden&&(D=requestAnimationFrame(K))};document.addEventListener("visibilitychange",A);var ee="attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }",te=`
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uSize, uPar, uSpot;
uniform vec4 uCrop, uCur;   // uCur: xy = the pointer, zw = the lantern it kindles (picture coordinates)
uniform float uT, uRad, uMist, uFlick, uBreath, uSmoke, uWater, uSheen, uFloor, uDolly, uRise, uExpo;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float b2(vec2 a){ a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }
float b8(vec2 a){ return b2(.25 * a) * .0625 + b2(.5 * a) * .25 + b2(a) + .0078125; }
vec4 layer(vec2 uv, float i){ return texture2D(uTex, vec2(uv.x, (clamp(uv.y, .002, .998) + i) / 3.)); }
void main(){
  vec2 cell = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 uv = uCrop.xy + cell / uSize * uCrop.zw;
  // the scroll is a slow camera move toward the lit detail: near things grow faster than far ones
  uv = uSpot + (uv - uSpot) / (1. + uDolly * (1.1 - layer(uv, 1.).r));
  float d0 = layer(uv, 1.).r;
  uv += uPar * (.65 - d0);
  float depth = layer(uv, 1.).r;
  if (uWater > 0.) uv.x += uWater * sin(uv.y * 420. + uT * 2.1) * smoothstep(.9, .97, uv.y);
  float L = layer(uv, 0.).r, m = layer(uv, 2.).r;
  // the closing ring rises: only sky and ring (farther than every ridge) move, so the mountains hide it
  if (uRise > 0. && depth > .9) { vec2 up = vec2(uv.x, abs(uv.y - uRise)); L = layer(up, 0.).r; m = layer(up, 2.).r; }   // abs: mirror the sky past the top edge
  // mist: two slow sheets, nearer ones travel faster
  if (uMist > 0.) {
    float n = noise(vec2(uv.x * 5. - uT * .16 * (1.2 - depth), uv.y * 19. + depth * 9.)) * .65
            + noise(vec2(uv.x * 13. - uT * .31 * (1.2 - depth), uv.y * 41.)) * .35;
    float band = smoothstep(uFloor, uFloor + .2, depth) * (1. - smoothstep(.9, .99, depth));
    float f = smoothstep(.5, .82, n) * band * uMist * (1. - m);
    L = mix(L, .74, f);
  }
  float d = length((uv - uSpot) * vec2(1., uCrop.w > 0. ? uSize.y / uSize.x * uCrop.z / uCrop.w : 1.));
  float halo = exp(-d * d / (uRad * uRad));
  if (uFlick > 0.) {
    float f = (noise(vec2(uT * 7., 1.)) - .5) + .6 * (noise(vec2(uT * 19., 5.)) - .5);
    L *= 1. + uFlick * f * m;
    L += uFlick * f * halo * .35;
  }
  L += uBreath * sin(uT * 1.25) * halo * (1. - m * .5);
  if (uSmoke > 0. && uv.y < uSpot.y) {
    float up = uSpot.y - uv.y;
    float x = uv.x - uSpot.x + .05 * sin(up * 17. - uT * 1.1) * up * 4. + (noise(vec2(up * 7. - uT * .45, 2.)) - .5) * up * .5;
    float w = exp(-x * x / (.0006 + up * up * .035)) * smoothstep(0., .05, up) * smoothstep(.44, .12, up);
    L += uSmoke * w * smoothstep(.3, .75, noise(vec2(x * 24., up * 13. - uT * .8)));
  }
  if (uSheen > 0.) {
    float s = uv.x * .8 + uv.y * .5 - (fract(uT * .085) * 2.6 - .5);
    L += uSheen * exp(-s * s * 90.) * (1. - m);
  }
  L *= uExpo;   // night behind the app windows
  // the pointer is a lantern: warmer dots in a soft radius, and the nearest stone lantern catches
  vec2 pq = (uv - uCur.xy) / uCrop.zw * uSize;
  float lamp = exp(-dot(pq, pq) / 4900.);
  L += lamp * (.06 + L * .42);
  vec2 kq = (uv - uCur.zw) / uCrop.zw * uSize;
  float kr = 8. + 30. * (1. - layer(uCur.zw, 1.).r);
  float kin = exp(-dot(kq, kq) / (kr * kr));
  L = mix(L, .97, kin * .85);
  m = max(m, kin);
  float v = clamp((L - .035) * 1.06, 0., 1.);
  v = v * .35 + v * v * (3. - 2. * v) * .65;
  float t = b8(cell);
  vec3 bg = vec3(.0588, .0392, .0314), deep = vec3(.7216, .1569, .0392), amber = vec3(.9647, .7686, .5569),
       ember = vec3(1., .3529, .1216), pearl = vec3(1., .9451, .8863);
  vec3 c;
  if (m > b8(cell + vec2(5., 3.))) {
    float x = v * 3.;
    float k = floor(min(x, 2.));
    float i = k + step(t, x - k);
    c = i < .5 ? bg : i < 1.5 ? ember : i < 2.5 ? amber : pearl;
  } else {
    float x = v * 2.;
    float k = floor(min(x, 1.));
    float i = k + step(t, x - k);
    c = i < .5 ? bg : i < 1.5 ? deep : amber;
  }
  gl_FragColor = vec4(c, 1.);
}`,C=null;function j(){if(C!==null)return C;let t=document.createElement("canvas"),e=t.getContext("webgl",{antialias:!1,alpha:!1,depth:!1,stencil:!1,failIfMajorPerformanceCaveat:!0});if(!e)return C=!1;let a=(n,m)=>{let g=e.createShader(n);return e.shaderSource(g,m),e.compileShader(g),g},o=e.createProgram();if(e.attachShader(o,a(e.VERTEX_SHADER,ee)),e.attachShader(o,a(e.FRAGMENT_SHADER,te)),e.linkProgram(o),!e.getProgramParameter(o,e.LINK_STATUS))return console.warn("art shader:",e.getProgramInfoLog(o)),C=!1;e.useProgram(o),e.bindBuffer(e.ARRAY_BUFFER,e.createBuffer()),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0);let s={};for(let n of["uSize","uPar","uSpot","uCrop","uT","uRad","uMist","uFlick","uBreath","uSmoke","uWater","uSheen","uFloor","uCur","uDolly","uRise","uExpo"])s[n]=e.getUniformLocation(o,n);return t.addEventListener("webglcontextlost",()=>{C=!1,q.forEach(n=>n.lost?.())}),C={gl:e,canvas:t,u:s}}var re={lanterns:{spot:[.73,.69],rad:.1,mist:.7,floor:.45,flick:.6,petals:22,dolly:.34,expo:.56,lanterns:[1,0,0]},deep:{spot:[.73,.69],rad:.1,mist:.85,floor:.45,flick:.6,petals:18,dolly:.16,lanterns:[1.14,.05,.2]},"tile-agents":{spot:[.66,.33],rad:.1,mist:.9,floor:.45,flick:.65,petals:15,dolly:.1,lanterns:[1.5,.3,-.92]},torii:{spot:[.5,.52],rad:.14,mist:.4,floor:.2,breath:.12,petals:26,dolly:.22,expo:.5},"torii-wide":{spot:[.286,.52],rad:.13,mist:.45,floor:.2,breath:.13,petals:34,dolly:.26},"tile-guard":{spot:[.5,.28],rad:.17,mist:.45,floor:.2,breath:.14,petals:15,dolly:.12},seal:{spot:[.39,.45],rad:.32,sheen:.3,flick:.5,breath:.06,petals:16,dolly:.07},"tile-signer":{spot:[.38,.23],rad:.26,sheen:.3,flick:.5,breath:.07,petals:16,dolly:.07},kintsugi:{spot:[.53,.27],rad:.26,smoke:.08,sheen:.22,flick:.42,petals:12,dolly:.07},horizon:{spot:[.7,.47],rad:.2,mist:.6,floor:.12,breath:.08,water:.004,petals:40,rise:.2}};function oe([t,e,a],o){let s=[0,2.5,-1.3],n=[.1,1.25,7],m=Math.tan(23*Math.PI/180),g=(r,l)=>r.map((b,w)=>b-l[w]),d=(r,l)=>r[0]*l[0]+r[1]*l[1]+r[2]*l[2],E=r=>r.map(l=>l/Math.hypot(...r)),k=(r,l)=>[r[1]*l[2]-r[2]*l[1],r[2]*l[0]-r[0]*l[2],r[0]*l[1]-r[1]*l[0]],T=E(g(n,s)),x=E(k([0,1,0],T)),c=k(T,x),h=[];for(let r=0;r<7;r++)for(let l=-7;l<7;l++){let b=g([(l+.5)*2.3,1.13,3.3+r*2.3],s),w=d(b,T),R=(d(b,x)/w/m-e)/t,M=(d(b,c)/w/m-a)/t,L=(R/o+1)/2,z=(1-M)/2;L>.02&&L<.98&&z>.02&&z<.98&&h.push([L,z])}return h}function ae(t){let e=t.dataset.art,a=re[e],[o,s]=(t.dataset.focus||"0.5 0.5").split(" ").map(Number),n,m,g,d,E=!1,k=!1,T=!1,x=0,c=0,h=[0,0,1,1],r=[],l=[],b=[0,0],w=[0,0],R=[-9,-9,-9,-9],M=null,L=()=>{let f=t.clientWidth,i=t.clientHeight;if(!f||!i||!d)return;[x,c]=N(n,f,i);let S=d.naturalWidth,u=d.naturalHeight/3,p=Math.max(f/S,i/u),F=f/p/S/1.025,y=i/p/u/1.025;h=[(1-F)*o,(1-y)*s,F,y],r=Array.from({length:a.petals},()=>_(x,c,!0)),a.lanterns&&(l=oe(a.lanterns,S/u))},z=()=>{if(t.dataset.z)return+t.dataset.z;let f=t.getBoundingClientRect();return Math.min(1,Math.max(0,(innerHeight-f.top)/(innerHeight+f.height)))},$={visible:()=>k&&!!g&&!T&&x>0,lost(){T=!0,n?.remove()},draw(f,i){let S=j();if(!S)return;let{gl:u,u:p}=S;S.canvas.width<x&&(S.canvas.width=x),S.canvas.height<c&&(S.canvas.height=c),b[0]+=(w[0]-b[0])*.12,b[1]+=(w[1]-b[1])*.12,u.viewport(0,0,x,c),u.bindTexture(u.TEXTURE_2D,g),u.uniform2f(p.uSize,x,c),u.uniform4f(p.uCrop,...h),u.uniform2f(p.uPar,b[0],b[1]),u.uniform2f(p.uSpot,...a.spot),u.uniform1f(p.uT,f%600),u.uniform1f(p.uRad,a.rad),u.uniform1f(p.uMist,a.mist||0),u.uniform1f(p.uFloor,a.floor||0),u.uniform1f(p.uFlick,a.flick||0),u.uniform1f(p.uBreath,a.breath||0),u.uniform1f(p.uSmoke,a.smoke||0),u.uniform1f(p.uWater,a.water||0),u.uniform1f(p.uSheen,a.sheen||0);let F=z();if(u.uniform1f(p.uExpo,a.expo||1),u.uniform1f(p.uDolly,(a.dolly||0)*F),u.uniform1f(p.uRise,(a.rise||0)*Math.max(0,1-F/.62)**1.6),R.fill(-9),M){let y=t.getBoundingClientRect(),B=h[0]+(M[0]-y.left)/y.width*h[2],X=h[1]+(M[1]-y.top)/y.height*h[3];R[0]=B,R[1]=X;let H=.14;for(let[O,Y]of l){let G=Math.hypot(O-B,(Y-X)*(d.naturalHeight/3/d.naturalWidth));G<H&&(H=G,R[2]=O,R[3]=Y)}}u.uniform4f(p.uCur,...R),u.drawArrays(u.TRIANGLES,0,3),m.drawImage(S.canvas,0,S.canvas.height-c,x,c,0,0,x,c);for(let y of r)y.x+=y.vx*i,y.y+=y.vy*i,(y.x>x+4||y.y>c+4)&&Object.assign(y,_(x,c,!1)),P(m,y,f);n.classList.contains("on")||n.classList.add("on")}},J=async()=>{let f=j();if(!f)return;d=new Image,d.src=`/img/art/${e}-src.webp`,await d.decode();let{gl:i}=f;g=i.createTexture(),i.bindTexture(i.TEXTURE_2D,g),i.texImage2D(i.TEXTURE_2D,0,i.LUMINANCE,i.LUMINANCE,i.UNSIGNED_BYTE,d);for(let S of[i.TEXTURE_WRAP_S,i.TEXTURE_WRAP_T])i.texParameteri(i.TEXTURE_2D,S,i.CLAMP_TO_EDGE);i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.LINEAR),n=document.createElement("canvas"),n.setAttribute("aria-hidden","true"),m=n.getContext("2d"),t.appendChild(n),L(),new ResizeObserver(L).observe(t),q.add($),A()};new IntersectionObserver(f=>{f[0].isIntersecting&&!E&&(E=!0,J().catch(i=>console.warn("art:",e,i.message)))},{rootMargin:"240px"}).observe(t),new IntersectionObserver(f=>{k=f[0].isIntersecting,k&&A()}).observe(t);let W=t.closest("[data-art-host]")||t.parentElement;W.addEventListener("pointermove",f=>{let i=t.getBoundingClientRect();w[0]=((f.clientX-i.left)/i.width-.5)*.022,w[1]=((f.clientY-i.top)/i.height-.5)*.016,M=[f.clientX,f.clientY]},{passive:!0}),W.addEventListener("pointerleave",()=>{w[0]=w[1]=0,M=null})}function ne(t){let e=document.createElement("canvas");e.className="petals",e.setAttribute("aria-hidden","true"),t.appendChild(e);let a=e.getContext("2d"),o=0,s=0,n=1,m=!0,g=[],d=[],E=0,k=0,T=0,x=()=>{let c=t.clientWidth,h=t.clientHeight;!c||!h||([o,s]=N(e,c,h),n=o/c,g=Array.from({length:22},(r,l)=>({..._(o,s,!0),x:v(o*.38,o),near:l<7,big:!0,c:I[l%3]})))};new ResizeObserver(x).observe(t),new IntersectionObserver(c=>{m=c[0].isIntersecting,m&&A()}).observe(t),addEventListener("once:key",({detail:{x:c,y:h,phase:r,cycle:l}})=>{if(l===k&&r>E&&r>.33&&E<.68){for(T+=(Math.min(r,.68)-Math.max(E,.33))*230;T>=1&&d.length<130;T--){let b=v(0,6.28),w=v(8,52);d.push({x:c*n+v(-26,14),y:h*n+v(-14,22),vx:Math.cos(b)*w+14,vy:Math.sin(b)*w-16,p:v(0,6.28),f:v(2,6),c:I[Math.random()*4|0],big:!0,near:Math.random()<.22,life:v(1.4,3.4)})}T=Math.min(T,1),A()}E=r,k=l}),q.add({visible:()=>m&&o>0,draw(c,h){a.clearRect(0,0,o,s);for(let r of g)r.x+=r.vx*h,r.y+=r.vy*h,(r.x>o+4||r.y>s*.86)&&Object.assign(r,_(o,s,!1),{x:v(o*.3,o*.85),y:v(0,s*.3),big:!0,c:r.c}),P(a,r,c);d=d.filter(r=>(r.life-=h)>0);for(let r of d)r.vx*=.97,r.vy=r.vy*.97+22*h,r.x+=r.vx*h,r.y+=r.vy*h,(r.life>.5||Math.sin(r.life*40)>0)&&P(a,r,c)}}),x(),A()}if(Z){let t=()=>{for(let o of document.querySelectorAll(".art[data-art]"))ae(o);let a=document.querySelector(".hero .stage");a&&ne(a)},e=()=>(window.requestIdleCallback||(a=>setTimeout(a,300)))(t,{timeout:1500});document.readyState==="complete"?e():addEventListener("load",e)}
